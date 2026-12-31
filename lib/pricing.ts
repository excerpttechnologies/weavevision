import { PROVIDER_PRICING, USD_TO_INR, VISION_PRICING } from "./pricing-config";
import type { CostBreakdown, TokenUsage } from "./types";

export type ImageModelPricing = {
  label: string;
  provider: "openai" | "gemini";
  textInputPerMillion: number;
  imageInputPerMillion: number;
  imageOutputPerMillion: number;
  textOutputPerMillion?: number;
};

export const IMAGE_MODELS: Record<string, ImageModelPricing> = Object.fromEntries(
  Object.entries(PROVIDER_PRICING).map(([model, pricing]) => [
    model,
    {
      label: pricing.label,
      provider: pricing.provider,
      textInputPerMillion: pricing.textInputPerMillion,
      imageInputPerMillion: pricing.imageInputPerMillion,
      imageOutputPerMillion: pricing.imageOutputPerMillion,
      textOutputPerMillion: pricing.textOutputPerMillion,
    },
  ]),
);

export const IMAGE_MODEL_IDS = Object.keys(IMAGE_MODELS);

/** Returns pricing for a known model, or a zero-cost placeholder for unknowns. */
export function getImageModelPricing(model: string): ImageModelPricing & { isUnknown?: boolean } {
  if (IMAGE_MODELS[model]) return IMAGE_MODELS[model];
  // Unknown model — return zero rates so we never silently show another provider's price.
  return {
    label: model,
    provider: "gemini",
    textInputPerMillion: 0,
    imageInputPerMillion: 0,
    imageOutputPerMillion: 0,
    isUnknown: true,
  };
}

export function imageModelLabel(model: string): string {
  return getImageModelPricing(model).label;
}

export function getVisionPricing(model: string) {
  return VISION_PRICING[model] ?? VISION_PRICING["gpt-6.2-sol"];
}

function normalizeQuality(quality: string) {
  const baseQuality = quality === "xhigh" || quality === "max" ? "high" : quality;
  return ["low", "medium", "high"].includes(baseQuality) ? baseQuality : "medium";
}

/** Patch-based estimate for a 32px image grid. Used for pre-generation estimates only. */
function estimateImageInputTokens(width: number, height: number): number {
  return Math.max(1, Math.ceil(width / 32) * Math.ceil(height / 32));
}

function aspectKey(size: string) {
  if (size === "1024x1024") return "square";
  if (size === "1536x1024") return "landscape";
  return "portrait";
}

const OPENAI_OUTPUT_TOKEN_ESTIMATES: Record<string, Record<string, Record<string, number>>> = {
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

function estimateOpenAIOutputTokens(quality: string, size: string): number {
  const base =
    OPENAI_OUTPUT_TOKEN_ESTIMATES[normalizeQuality(quality)]?.[size]?.[aspectKey(size)] ?? 1584;
  if (quality === "xhigh") return base * 2;
  if (quality === "max") return base * 3;
  return base;
}

function estimateGeminiOutputTokens(size: string): number {
  const pixels = size.split("x").reduce((total, value) => {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? total * number : total;
  }, 1);
  return Math.max(1, Math.round((pixels / 1_048_576) * 1120));
}

function getOutputTokenEstimate(input: GenerationEstimateInput): number {
  const pricing = PROVIDER_PRICING[input.model];
  if (pricing?.provider === "gemini") return estimateGeminiOutputTokens(input.size);
  return estimateOpenAIOutputTokens(input.quality, input.size);
}

export function tokensToUsd(
  usage: TokenUsage,
  model: string,
  outputImages = 0,
): CostBreakdown {
  const rates = getImageModelPricing(model);
  const textTokens = usage.textInputTokens ?? usage.inputTokens ?? 0;
  const imageTokens = usage.imageInputTokens ?? 0;
  const imageOutputTokens =
    usage.imageOutputTokens ??
    (rates.provider === "gemini" ? outputImages * estimateGeminiOutputTokens("1024x1024") : 0);
  const textOutputTokens =
    usage.textOutputTokens ??
    (rates.provider === "gemini" && usage.imageOutputTokens !== undefined
      ? Math.max(0, (usage.outputTokens ?? 0) - usage.imageOutputTokens)
      : 0);
  const textInputUsd = (textTokens * rates.textInputPerMillion) / 1_000_000;
  const imageInputUsd = (imageTokens * rates.imageInputPerMillion) / 1_000_000;
  const imageOutputUsd = (imageOutputTokens * rates.imageOutputPerMillion) / 1_000_000;
  const textOutputUsd = (textOutputTokens * (rates.textOutputPerMillion ?? 0)) / 1_000_000;
  return {
    textInputUsd,
    imageInputUsd,
    imageOutputUsd,
    textOutputUsd,
    totalUsd: textInputUsd + imageInputUsd + imageOutputUsd + textOutputUsd,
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
  const outputTokens = getOutputTokenEstimate(input) * input.outputCount;
  const textInputUsd = (textInputTokens * rates.textInputPerMillion) / 1_000_000;
  const imageInputUsd = (imageInputTokens * rates.imageInputPerMillion) / 1_000_000;
  const imageOutputUsd = (outputTokens * rates.imageOutputPerMillion) / 1_000_000;
  const totalUsd = textInputUsd + imageInputUsd + imageOutputUsd;
  const breakdown: CostBreakdown = {
    textInputUsd,
    imageInputUsd,
    imageOutputUsd,
    textOutputUsd: 0,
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

export { USD_TO_INR };
