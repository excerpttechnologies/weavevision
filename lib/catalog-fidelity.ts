import sharp from "sharp";
import { analyzeProductWithGemini } from "./gemini";
import { analyzeProduct } from "./openai";
import { calculateVisionCost } from "./pricing";
import type { AiProvider, CatalogProductKind, FidelityCheck, ProductAttributes } from "./types";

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

const ATTRIBUTE_KEYS: (keyof ProductAttributes)[] = [
  "category",
  "primaryColor",
  "secondaryColor",
  "borderColor",
  "borderDesign",
  "palluColor",
  "palluDesign",
  "motifs",
  "patternType",
  "fabricTexture",
  "decorativeDetails",
];

/** Ordinary fabrics that must never be turned into a tissue-like metallic fabric. */
const ORDINARY_FABRICS = [
  "cotton",
  "silk",
  "chiffon",
  "georgette",
  "linen",
  "rayon",
  "viscose",
  "crepe",
  "chanderi",
  "muslin",
  "khadi",
  "organza",
  "net",
  "velvet",
  "wool",
  "jacquard",
  "banarasi",
  "kanjivaram",
  "tussar",
];

const METALLIC_TISSUE_TERMS = ["tissue", "metallic", "foil", "lame", "glitter"];

const ZARI_EMBROIDERY_TERMS = [
  "zari",
  "zari work",
  "embroidery",
  "embroidered",
  "thread work",
  "sequin",
  "mirror work",
  "gotapatti",
  "gota",
];

const SAREE_DESIGN_FIELDS: { key: keyof ProductAttributes; label: string }[] = [
  { key: "borderColor", label: "Border colour" },
  { key: "borderDesign", label: "Border design" },
  { key: "palluColor", label: "Pallu colour" },
  { key: "palluDesign", label: "Pallu design" },
  { key: "motifs", label: "Motifs" },
  { key: "decorativeDetails", label: "Zari and embroidery details" },
];

function attributeBlob(attributes: ProductAttributes, extra?: string): string {
  const parts: string[] = [];
  for (const key of ATTRIBUTE_KEYS) {
    const value = attributes[key];
    if (typeof value === "string" && value.trim()) parts.push(value.trim().toLowerCase());
  }
  if (extra?.trim()) parts.push(extra.trim().toLowerCase());
  return parts.join(" ");
}

function foundTerms(blob: string, terms: string[]): string[] {
  return terms.filter((term) => blob.includes(term));
}

/**
 * Category-specific review criteria (fabrics and sarees). Pure and deterministic
 * so the same rules power the automatic check and the review tests.
 */
export function evaluateCategoryFidelity(input: {
  productKind?: CatalogProductKind;
  category?: string;
  fabricType?: string;
  expected: ProductAttributes;
  observed: ProductAttributes;
}): { issues: string[]; critical: boolean } {
  const issues: string[] = [];
  let critical = false;
  const category = (input.category ?? input.expected.category ?? "").toLowerCase();
  const kind: CatalogProductKind =
    input.productKind ??
    (category.includes("saree")
      ? "saree"
      : category.includes("fabric")
        ? "fabric"
        : "other-textile");

  const expectedBlob = attributeBlob(input.expected, input.fabricType);
  const observedBlob = attributeBlob(input.observed);

  if (kind === "fabric" || kind === "other-textile") {
    const expectedFabrics = foundTerms(expectedBlob, ORDINARY_FABRICS);
    const observedFabrics = foundTerms(observedBlob, ORDINARY_FABRICS);
    const expectedMetallic = foundTerms(expectedBlob, METALLIC_TISSUE_TERMS);
    const observedMetallic = foundTerms(observedBlob, METALLIC_TISSUE_TERMS);

    // Fabric type must not silently change (e.g. cotton described as silk).
    if (expectedFabrics.length > 0 && observedFabrics.length > 0) {
      const overlap = expectedFabrics.some((term) => observedFabrics.includes(term));
      if (!overlap) {
        issues.push(
          `Actual fabric type differs: expected ${expectedFabrics.join("/")}, generated looks like ${observedFabrics.join("/")}.`,
        );
        critical = true;
      }
    }

    // Ordinary cotton/silk/chiffon/georgette must never become tissue-like metallic.
    if (
      expectedFabrics.length > 0 &&
      expectedMetallic.length === 0 &&
      observedMetallic.length > 0
    ) {
      issues.push(
        `The fabric appears to have been converted into a tissue-like metallic finish (${observedMetallic.join("/")}) instead of the original ${expectedFabrics.join("/")}.`,
      );
      critical = true;
    }

    // Shine or matte finish.
    const expectedMatte = /\bmatte\b|\bno shine\b|\bnon[ -]?shiny\b/.test(expectedBlob);
    const observedShiny = /\bshiny\b|\bglossy\b|\bgloss\b|\blustrous metallic\b/.test(observedBlob);
    if (expectedMatte && observedShiny && !/\bshiny\b|\bglossy\b/.test(expectedBlob)) {
      issues.push("The finish changed from matte to shiny/glossy.");
      critical = true;
    }

    // Transparency.
    const expectedSheer = /\bsheer\b|\btransparent\b|\bsemi[ -]?sheer\b/.test(expectedBlob);
    const expectedOpaque = /\bopaque\b/.test(expectedBlob);
    const observedSheer = /\bsheer\b|\btransparent\b/.test(observedBlob);
    const observedOpaque = /\bopaque\b/.test(observedBlob);
    if (expectedOpaque && observedSheer && !expectedSheer) {
      issues.push("The fabric became transparent/sheer instead of opaque.");
      critical = true;
    }
    if (expectedSheer && observedOpaque && !expectedOpaque) {
      issues.push("The fabric became opaque instead of sheer/transparent.");
      critical = true;
    }

    // Natural folds.
    const observedStiff = /\bstiff\b|\brigid\b|\bcardboard\b|\bhard folds\b/.test(observedBlob);
    const expectedStiff = /\bstiff\b|\brigid\b/.test(expectedBlob);
    if (observedStiff && !expectedStiff) {
      issues.push("The fabric lost its natural folds and looks stiff.");
    }
  }

  if (kind === "saree") {
    // Design identity: border, pallu, motifs, zari/embroidery must stay intact.
    for (const field of SAREE_DESIGN_FIELDS) {
      const expectedValue = String(input.expected[field.key] ?? "").trim();
      if (!expectedValue) continue;
      const observedValue = String(input.observed[field.key] ?? "").trim();
      if (!observedValue || !valuesMatch(expectedValue, observedValue)) {
        issues.push(
          observedValue
            ? `${field.label} was altered: expected "${expectedValue}", generated "${observedValue}".`
            : `${field.label} is missing in the generated image (expected "${expectedValue}").`,
        );
        critical = true;
      }
    }

    const expectedZari = foundTerms(expectedBlob, ZARI_EMBROIDERY_TERMS);
    const observedZari = foundTerms(observedBlob, ZARI_EMBROIDERY_TERMS);
    if (expectedZari.length > 0 && observedZari.length === 0) {
      issues.push(
        `The original zari/embroidery details (${expectedZari.join("/")}) are missing from the generated saree.`,
      );
      critical = true;
    }
    if (expectedZari.length === 0 && observedZari.length > 0) {
      issues.push(
        `The generated saree introduces new zari/embroidery (${observedZari.join("/")}) that is not in the original.`,
      );
      critical = true;
    }
  }

  return { issues, critical };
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
  productKind?: CatalogProductKind;
  fabricType?: string;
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
  const categoryCheck = evaluateCategoryFidelity({
    productKind: input.productKind,
    category: input.expected.category,
    fabricType: input.fabricType,
    expected: input.expected,
    observed,
  });
  for (const issue of categoryCheck.issues) {
    if (!issues.includes(issue)) issues.push(issue);
  }
  const hasCriticalFailure = criticalFailure || categoryCheck.critical;

  const costUsd = usage
    ? calculateVisionCost(
        { input_tokens: usage.inputTokens, output_tokens: usage.outputTokens },
        model,
      )
    : 0;

  if (compared === 0 && categoryCheck.issues.length === 0) {
    return {
      checked: true,
      passed: true,
      issues: [],
      note: "No product attributes were available to compare.",
      costUsd,
    };
  }

  const score = compared > 0 ? matched / compared : 1;
  const passed = !hasCriticalFailure && score >= 0.5;

  return {
    checked: true,
    passed,
    score,
    issues,
    costUsd,
  };
}
