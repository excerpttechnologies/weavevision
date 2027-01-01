import sharp from "sharp";
import { analyzeProductWithGemini } from "./gemini";
import { analyzeProduct } from "./openai";
import { calculateVisionCost } from "./pricing";
import type { AiProvider, FidelityCheck, ProductAttributes } from "./types";

type ImageSource = {
  buffer: Buffer;
  contentType: string;
  extension: string;
};

const COMPARE_FIELDS: {
  key: keyof ProductAttributes;
  label: string;
  critical?: boolean;
}[] = [
  { key: "primaryColor", label: "Body colour", critical: true },
  { key: "secondaryColor", label: "Secondary colour" },
  { key: "borderColor", label: "Border colour" },
  { key: "borderDesign", label: "Border design" },
  { key: "palluColor", label: "Pallu colour" },
  { key: "palluDesign", label: "Pallu design" },
  { key: "motifs", label: "Motifs" },
  { key: "patternType", label: "Pattern type" },
  { key: "fabricTexture", label: "Fabric texture" },
  { key: "decorativeDetails", label: "Decorative details" },
];

const STOPWORDS = new Set([
  "with",
  "and",
  "the",
  "a",
  "an",
  "of",
  "on",
  "in",
  "to",
  "is",
  "very",
  "fine",
  "style",
  "look",
  "appearance",
  "visible",
  "plain",
]);

function tokens(value: string): string[] {
  return (value.toLowerCase().match(/[a-z]+/g) ?? []).filter(
    (token) => token.length > 1 && !STOPWORDS.has(token),
  );
}

function valuesMatch(expected: string, observed: string): boolean {
  const left = expected.trim().toLowerCase();
  const right = observed.trim().toLowerCase();
  if (!left || !right) return false;
  if (left === right) return true;
  if (left.includes(right) || right.includes(left)) return true;
  const leftTokens = tokens(left);
  const rightTokens = tokens(right);
  if (leftTokens.length === 0 || rightTokens.length === 0) return false;
  const rightSet = new Set(rightTokens);
  const overlap = leftTokens.filter((token) => rightSet.has(token)).length;
  return overlap / Math.min(leftTokens.length, rightTokens.length) >= 0.5;
}

async function qualityIssues(buffer: Buffer): Promise<string[]> {
  try {
    const metadata = await sharp(buffer, { failOn: "error" }).metadata();
    if (!metadata.width || !metadata.height) {
      return ["The generated image has no readable dimensions."];
    }
    if (Math.min(metadata.width, metadata.height) < 512) {
      return [
        `The generated image is low resolution (${metadata.width}×${metadata.height}).`,
      ];
    }
    return [];
  } catch {
    return ["The generated image could not be decoded."];
  }
}

function compareAttributes(
  expected: ProductAttributes,
  observed: ProductAttributes,
): { matched: number; compared: number; issues: string[]; criticalFailure: boolean } {
  let matched = 0;
  let compared = 0;
  let criticalFailure = false;
  const issues: string[] = [];

  for (const field of COMPARE_FIELDS) {
    const expectedValue = String(expected[field.key] ?? "").trim();
    if (!expectedValue) continue;
    compared += 1;
    const observedValue = String(observed[field.key] ?? "").trim();
    if (!observedValue) {
      issues.push(`${field.label} is missing in the generated image (expected "${expectedValue}").`);
      if (field.critical) criticalFailure = true;
      continue;
    }
    if (valuesMatch(expectedValue, observedValue)) {
      matched += 1;
    } else {
      issues.push(
        `${field.label} differs: expected "${expectedValue}", generated "${observedValue}".`,
      );
      if (field.critical) criticalFailure = true;
    }
  }

  return { matched, compared, issues, criticalFailure };
}

/**
 * Product fidelity and quality check for one generated catalog image.
 * It verifies the output can be decoded at catalog resolution, then uses the
 * configured vision service to read back the product attributes from the
 * generated image and compares them with the source product analysis.
 * Best-effort: a check infrastructure failure never fails a paid generation.
 */
export async function checkProductFidelity(input: {
  provider: AiProvider;
  generatedImage: ImageSource;
  expected: ProductAttributes;
}): Promise<FidelityCheck> {
  const decodeIssues = await qualityIssues(input.generatedImage.buffer);
  if (decodeIssues.length > 0) {
    return {
      checked: true,
      passed: false,
      score: 0,
      issues: decodeIssues,
    };
  }

  const dataUrl = `data:${input.generatedImage.contentType};base64,${input.generatedImage.buffer.toString("base64")}`;
  let observed: ProductAttributes;
  let model = "";
  let usage: { inputTokens?: number; outputTokens?: number } | undefined;

  try {
    const result =
      input.provider === "gemini"
        ? await analyzeProductWithGemini([dataUrl], input.expected.category)
        : await analyzeProduct([dataUrl], input.expected.category);
    observed = result.attributes ?? {};
    model = result.model;
    usage = result.usage;
  } catch {
    return {
      checked: false,
      passed: true,
      issues: [],
      note: "The fidelity check could not analyse the generated image.",
    };
  }

  const { matched, compared, issues, criticalFailure } = compareAttributes(
    input.expected,
    observed,
  );

  const costUsd = usage
    ? calculateVisionCost(
        { input_tokens: usage.inputTokens, output_tokens: usage.outputTokens },
        model,
      )
    : 0;

  if (compared === 0) {
    return {
      checked: true,
      passed: true,
      issues: [],
      note: "No product attributes were available to compare.",
      costUsd,
    };
  }

  const score = matched / compared;
  const passed = !criticalFailure && score >= 0.5;

  return {
    checked: true,
    passed,
    score,
    issues,
    costUsd,
  };
}
