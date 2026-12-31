import type { CostBreakdown, TokenUsage } from "./types";

type ImageModelPricing = {
  label: string;
  textInputPerMillion: number;
  imageInputPerMillion: number;
  imageOutputPerMillion: number;
};

/**
 * Rates verified against the OpenAI pricing page (image generation section)
 * on 2026-12-21. Prices are USD per 1M tokens.
 */
export const IMAGE_MODELS: Record<string, ImageModelPricing> = {
  // ── OpenAI image models ──────────────────────────────────────────────────
  "gpt-image-2.6-sunburst": {
    label: "GPT Image 2.6 Sunburst",
    textInputPerMillion: 5,
    imageInputPerMillion: 8,
    imageOutputPerMillion: 30,
  },
  "gpt-image-2.6-flare": {
    label: "GPT Image 2.6 Flare",
    textInputPerMillion: 5,
    imageInputPerMillion: 8,
    imageOutputPerMillion: 30,
  },
  "gpt-image-2.5-sunburst": {
    label: "GPT Image 2.5 Sunburst",
    textInputPerMillion: 5,
    imageInputPerMillion: 8,
    imageOutputPerMillion: 30,
  },
  "gpt-image-2.5-flare": {
    label: "GPT Image 2.5 Flare",
    textInputPerMillion: 5,
    imageInputPerMillion: 8,
    imageOutputPerMillion: 30,
  },
  "gpt-image-2": {
    label: "GPT Image 2",
    textInputPerMillion: 5,
    imageInputPerMillion: 8,
    imageOutputPerMillion: 30,
  },
  "gpt-image-1": {
    label: "GPT Image 1",
    textInputPerMillion: 5,
    imageInputPerMillion: 10,
    imageOutputPerMillion: 40,
  },
  // ── Gemini image models ──────────────────────────────────────────────────
  // Pricing: Google AI flat per-image rates converted to approximate token
  // equivalents for the shared estimate calculation.
  // gemini-2.0-flash-preview-image-generation: ~$0.039 per image (1024×1024)
  // Approximated as token rates; actual billing is per-image not per-token.
  "gemini-2.0-flash-preview-image-generation": {
    label: "Gemini 2.0 Flash Image",
    textInputPerMillion: 0.1,
    imageInputPerMillion: 0.1,
    imageOutputPerMillion: 39_000, // ~$0.039 per image, expressed per 1M output tokens
  },
  "gemini-2.0-flash-exp-image-generation": {
    label: "Gemini 2.0 Flash Exp Image",
    textInputPerMillion: 0.1,
    imageInputPerMillion: 0.1,
    imageOutputPerMillion: 39_000,
  },
  "imagen-3.0-generate-002": {
    label: "Imagen 3",
    textInputPerMillion: 0,
    imageInputPerMillion: 0,
    imageOutputPerMillion: 0, // flat $0.03–$0.04 per image; shown as ~$0.00 until actual
  },
};

export const IMAGE_MODEL_IDS = Object.keys(IMAGE_MODELS);

/** Returns pricing for a known model, or a zero-cost placeholder for unknowns. */
export function getImageModelPricing(model: string): ImageModelPricing & { isUnknown?: boolean } {
  if (IMAGE_MODELS[model]) return IMAGE_MODELS[model];
  // Unknown model — return zero rates so we never silently show another provider's price.
  return {
    label: model,
    textInputPerMillion: 0,
    imageInputPerMillion: 0,
    imageOutputPerMillion: 0,
    isUnknown: true,
  };
}

export function imageModelLabel(model: string): string {
  return getImageModelPricing(model).label;
}

export const VISION_PRICING: Record<string, { inputPerMillion: number; outputPerMillion: number }> = {
  // OpenAI vision models
  "gpt-6.2-sol": { inputPerMillion: 2, outputPerMillion: 10 },
  "gpt-6.2-astra": { inputPerMillion: 8, outputPerMillion: 40 },
  "gpt-6.1-terra": { inputPerMillion: 1, outputPerMillion: 5 },
  "gpt-6-luna": { inputPerMillion: 0.1, outputPerMillion: 0.5 },
  "gpt-5.5": { inputPerMillion: 5, outputPerMillion: 30 },
  "gpt-5.4": { inputPerMillion: 2.5, outputPerMillion: 15 },
  "gpt-5.4-mini": { inputPerMillion: 0.75, outputPerMillion: 4.5 },
  "gpt-5.2": { inputPerMillion: 1.75, outputPerMillion: 14 },
  "gpt-5.1": { inputPerMillion: 1.25, outputPerMillion: 10 },
  "gpt-4.1": { inputPerMillion: 2, outputPerMillion: 8 },
  "gpt-4.1-mini": { inputPerMillion: 0.4, outputPerMillion: 1.6 },
  "gpt-4o": { inputPerMillion: 2.5, outputPerMillion: 10 },
  "gpt-4o-mini": { inputPerMillion: 0.15, outputPerMillion: 0.6 },
  // Gemini vision models (rates per 1M tokens, Google AI pricing)
  "gemini-2.0-flash": { inputPerMillion: 0.1, outputPerMillion: 0.4 },
  "gemini-2.0-flash-lite": { inputPerMillion: 0.075, outputPerMillion: 0.3 },
  "gemini-1.5-flash": { inputPerMillion: 0.075, outputPerMillion: 0.3 },
  "gemini-1.5-pro": { inputPerMillion: 1.25, outputPerMillion: 5 },
  "gemini-2.5-flash": { inputPerMillion: 0.15, outputPerMillion: 0.6 },
  "gemini-2.5-pro": { inputPerMillion: 1.25, outputPerMillion: 10 },
};

export function getVisionPricing(model: string) {
  return VISION_PRICING[model] ?? VISION_PRICING["gpt-6.2-sol"];
}

/** Documented output token counts for earlier GPT Image models, used only for estimates. */
const OUTPUT_TOKEN_ESTIMATES: Record<string, Record<string, Record<string, number>>> = {
  low: {
    "1024x1024": { square: 272 },
    "1024x1536": { portrait: 408 },
    "1536x1024": { landscape: 400 },
  },
  medium: {
    "1024x1024": { square: 1056 },
    "1024x1536": { portrait: 1584 },
    "1536x1024": { landscape: 1568 },
  },
  high: {
    "1024x1024": { square: 4160 },
    "1024x1536": { portrait: 6240 },
    "1536x1024": { landscape: 6208 },
  },
};

function estimateOutputTokens(quality: string, size: string): number {
  const baseQuality = quality === "xhigh" || quality === "max" ? "high" : quality;
  const base = OUTPUT_TOKEN_ESTIMATES[baseQuality]?.[size]?.[aspectKey(size)] ?? 1584;
  if (quality === "xhigh") return base * 2;
  if (quality === "max") return base * 3;
  return base;
}

function aspectKey(size: string) {
  if (size === "1024x1024") return "square";
  if (size === "1536x1024") return "landscape";
  return "portrait";
}

/** Patch-based estimate for a 32px image grid. Used for pre-generation estimates only. */
function estimateImageInputTokens(width: number, height: number): number {
  return Math.max(1, Math.ceil(width / 32) * Math.ceil(height / 32));
}

export function tokensToUsd(
  usage: TokenUsage,
  model: string,
): CostBreakdown {
  const rates = getImageModelPricing(model);
  const textTokens = usage.textInputTokens ?? usage.inputTokens ?? 0;
  const imageTokens = usage.imageInputTokens ?? 0;
  const outputTokens = usage.outputTokens ?? 0;
  const textInputUsd = (textTokens * rates.textInputPerMillion) / 1_000_000;
  const imageInputUsd = (imageTokens * rates.imageInputPerMillion) / 1_000_000;
  const imageOutputUsd = (outputTokens * rates.imageOutputPerMillion) / 1_000_000;
  return {
    textInputUsd,
    imageInputUsd,
    imageOutputUsd,
    totalUsd: textInputUsd + imageInputUsd + imageOutputUsd,
    isEstimate: false,
  };
}

export type GenerationEstimateInput = {
  model: string;
  quality: string;
  size: string;
  promptChars: number;
  inputImageCount: number;
  outputCount: number;
  usdToInr: number;
};

export function estimateGenerationCost(input: GenerationEstimateInput) {
  const rates = getImageModelPricing(input.model);
  const textInputTokens = Math.ceil(input.promptChars / 4);
  const sizeParts = input.size.split("x").map(Number);
  const inputWidth = Number.isFinite(sizeParts[0]) ? sizeParts[0] : 1024;
  const inputHeight = Number.isFinite(sizeParts[1]) ? sizeParts[1] : 1536;
  const imageInputTokens =
    input.inputImageCount * estimateImageInputTokens(inputWidth, inputHeight);
  const outputTokens = estimateOutputTokens(input.quality, input.size) * input.outputCount;
  const textInputUsd = (textInputTokens * rates.textInputPerMillion) / 1_000_000;
  const imageInputUsd = (imageInputTokens * rates.imageInputPerMillion) / 1_000_000;
  const imageOutputUsd = (outputTokens * rates.imageOutputPerMillion) / 1_000_000;
  const totalUsd = textInputUsd + imageInputUsd + imageOutputUsd;
  const breakdown: CostBreakdown = {
    textInputUsd,
    imageInputUsd,
    imageOutputUsd,
    totalUsd,
    isEstimate: true,
  };
  return {
    breakdown,
    textInputTokens,
    imageInputTokens,
    outputTokens,
    inr: totalUsd * input.usdToInr,
    inrPerImage: input.outputCount > 0 ? (totalUsd / input.outputCount) * input.usdToInr : 0,
  };
}

export function calculateVisionCost(
  usage: { input_tokens?: number; output_tokens?: number } | undefined,
  model: string,
): number {
  if (!usage) return 0;
  const rates = getVisionPricing(model);
  return (
    ((usage.input_tokens ?? 0) * rates.inputPerMillion +
      (usage.output_tokens ?? 0) * rates.outputPerMillion) /
    1_000_000
  );
}

export function formatUsd(value: number): string {
  if (!Number.isFinite(value)) return "$0.00";
  if (value > 0 && value < 0.01) return `$${value.toFixed(4)}`;
  return `$${value.toFixed(2)}`;
}

export function formatInr(value: number): string {
  if (!Number.isFinite(value)) return "₹0.00";
  return `₹${value.toFixed(2)}`;
}
