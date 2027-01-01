import { GoogleGenAI, type Part } from "@google/genai";
import { GenerationError } from "./openai";
import type { ProductAttributes, TokenUsage } from "./types";

// Re-export so callers can use the same error type for both providers.
export { GenerationError };

export class GeminiConfigError extends Error {}

// ── Model helpers ─────────────────────────────────────────────────────────────

export function geminiImageModel(): string {
  return process.env.GEMINI_IMAGE_MODEL?.trim() || "gemini-nano-banana-2.1";
}

export function geminiVisionModel(): string {
  return process.env.GEMINI_VISION_MODEL?.trim() || "gemini-3.7-flash";
}

export function hasGeminiKey(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

// ── Client singleton ──────────────────────────────────────────────────────────

let geminiClient: GoogleGenAI | null = null;
let geminiClientKey: string | null = null;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new GeminiConfigError(
      "GEMINI_API_KEY is not set in the server environment. Add it to .env and restart the server.",
    );
  }
  if (!geminiClient || geminiClientKey !== apiKey) {
    geminiClient = new GoogleGenAI({ apiKey });
    geminiClientKey = apiKey;
  }
  return geminiClient;
}

// ── Error helpers ─────────────────────────────────────────────────────────────

export function redactGeminiError(message: string): string {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return message;
  return message.split(key).join("[redacted]");
}

export function describeGeminiError(error: unknown): GenerationError {
  if (error instanceof GenerationError) return error;
  if (error instanceof GeminiConfigError) {
    return new GenerationError(error.message, 503, "missing_api_key");
  }
  if (error instanceof Error) {
    const msg = redactGeminiError(error.message || "Gemini request failed.");

    if (msg.includes("401") || msg.toLowerCase().includes("api key not valid")) {
      return new GenerationError(
        "Gemini rejected the API key. Check GEMINI_API_KEY on the server.",
        503,
        "invalid_api_key",
      );
    }
    if (msg.includes("403")) {
      return new GenerationError(
        `The configured Gemini model is not available to this API project. Check GEMINI_IMAGE_MODEL / GEMINI_VISION_MODEL.`,
        503,
        "model_not_found",
      );
    }
    if (msg.includes("404")) {
      return new GenerationError(
        `The configured Gemini model was not found. Verify GEMINI_IMAGE_MODEL / GEMINI_VISION_MODEL.`,
        503,
        "model_not_found",
      );
    }
    if (msg.includes("429")) {
      return new GenerationError(
        "Gemini rate-limited this request. Check your API quota or try again later.",
        429,
        "rate_limit_exceeded",
      );
    }
    if (msg.includes("408") || msg.includes("504") || error.name === "AbortError") {
      return new GenerationError(
        "The Gemini request timed out before a response was returned.",
        504,
        "timeout",
      );
    }
    if (msg.toLowerCase().includes("fetch failed") || msg.toLowerCase().includes("network")) {
      return new GenerationError(
        "The server could not reach Gemini. Check the network connection.",
        502,
        "network",
      );
    }
    if (msg.includes("did not return an image") || msg.includes("no image")) {
      return new GenerationError(
        "Gemini returned a response but did not include an image. Try rephrasing the prompt.",
        502,
        "no_image",
      );
    }
    return new GenerationError(msg, 502);
  }
  return new GenerationError("Gemini request failed for an unknown reason.", 502);
}

// ── Connection check ──────────────────────────────────────────────────────────

/**
 * Lightweight probe: validates the API key and image model endpoint
 * without consuming image-generation quota.
 */
export async function checkGeminiImageConnection(): Promise<void> {
  const client = getGeminiClient();
  const model = geminiImageModel();
  await client.models.get({ model });
}

// ── Product analysis (vision) ─────────────────────────────────────────────────

const ANALYSIS_SCHEMA = {
  type: "object",
  properties: {
    category:          { type: "string" },
    primaryColor:      { type: "string" },
    secondaryColor:    { type: "string" },
    borderColor:       { type: "string" },
    borderDesign:      { type: "string" },
    palluColor:        { type: "string" },
    palluDesign:       { type: "string" },
    motifs:            { type: "string" },
    patternType:       { type: "string" },
    fabricTexture:     { type: "string" },
    decorativeDetails: { type: "string" },
  },
  required: [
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
  ],
};

export async function analyzeProductWithGemini(
  imageDataUrls: string[],
  categoryHint?: string,
  erpDescription?: string,
): Promise<{ attributes: ProductAttributes; usage?: TokenUsage; model: string }> {
  const client = getGeminiClient();
  const model = geminiVisionModel();

  // Build parts: text instruction first, then each image
  const imageParts: Part[] = imageDataUrls.map((dataUrl) => {
    // dataUrl format: "data:<mimeType>;base64,<data>"
    const [header, base64Data] = dataUrl.split(",");
    const mimeType = header.replace("data:", "").replace(";base64", "") as
      | "image/jpeg"
      | "image/png"
      | "image/webp";
    return {
      inlineData: { mimeType, data: base64Data },
    };
  });

  const textInstruction = [
    "You are a careful Indian textile product analyst.",
    "Look at the supplied garment or fabric photograph and describe only what is clearly visible in the image.",
    "Do not guess fabric composition. Use an empty string when a field is not visible.",
    categoryHint ? `The user says the category is: ${categoryHint}.` : "",
    erpDescription
      ? `The ERP record describes this product as: "${erpDescription}". Use that only to understand the intended product type; describe only what is visibly present in the photographs. If the visible product clearly differs (for example colour or fibre), report the visible attributes accurately.`
      : "",
    "Return concise attribute values: colours as plain colour names (e.g. 'deep purple', 'gold'), designs as short phrases, no marketing language.",
    "If a part (like pallu or blouse) is not visible in the image, return an empty string for those fields.",
  ]
    .filter(Boolean)
    .join(" ");

  const contents: Part[] = [{ text: textInstruction }, ...imageParts];

  try {
    const response = await client.models.generateContent({
      model,
      contents: [{ role: "user", parts: contents }],
      config: {
        responseMimeType: "application/json",
        responseSchema: ANALYSIS_SCHEMA,
      },
    });

    const rawText = response.text ?? "";
    let parsed: ProductAttributes = {};
    try {
      parsed = JSON.parse(rawText) as ProductAttributes;
    } catch {
      // If JSON parsing fails, attempt to extract from text
      parsed = { category: categoryHint ?? "" };
    }

    const usage = response.usageMetadata;
    return {
      attributes: parsed,
      model,
      usage: usage
        ? {
            inputTokens: usage.promptTokenCount,
            outputTokens: usage.candidatesTokenCount,
            totalTokens: usage.totalTokenCount,
          }
        : undefined,
    };
  } catch (error) {
    throw describeGeminiError(error);
  }
}

// ── Image generation ──────────────────────────────────────────────────────────

function sizeToAspectRatio(size?: string): string {
  if (size === "1536x1024") return "3:2";
  if (size === "1024x1024") return "1:1";
  return "2:3";
}

function tokenCountForModality(
  details: { modality?: string; tokenCount?: number }[] | undefined,
  modality: string,
): number | undefined {
  const match = details?.find((detail) => detail.modality === modality);
  return match?.tokenCount;
}

export type GeminiGenerationInput = {
  prompt: string;
  /** Product reference images sent as inline data to guide generation. */
  images?: { buffer: Buffer; contentType: string; filename: string }[];
  size?: string;
  quality?: "low" | "medium" | "high" | "xhigh" | "max";
  count?: number;
};

export type GeminiGenerationOutput = {
  images: Buffer[];
  mimeType: string;
  model: string;
  size: string;
  quality: string;
  durationMs: number;
  provider: "gemini";
  usage?: TokenUsage;
};

export async function generateGeminiImages(
  input: GeminiGenerationInput,
): Promise<GeminiGenerationOutput> {
  const client = getGeminiClient();
  const model = geminiImageModel();
  const startedAt = Date.now();

  try {
    const count = Math.min(4, Math.max(1, input.count ?? 1));
    const allImages: Buffer[] = [];
    let mimeType = "image/png";
    let usage: TokenUsage | undefined;

    // Build the contents array: text prompt + reference image bytes (if any)
    // The Gemini image model supports interleaved text+image inputs for
    // reference-guided generation.
    const buildContents = (): Part[] => {
      const parts: Part[] = [];

      // Add reference images first so the model sees them before the instruction
      if (input.images && input.images.length > 0) {
        for (const img of input.images) {
          parts.push({
            inlineData: {
              mimeType: img.contentType as "image/jpeg" | "image/png" | "image/webp",
              data: img.buffer.toString("base64"),
            },
          });
        }
      }

      // Text prompt comes after the images
      parts.push({ text: input.prompt });
      return parts;
    };

    // Loop for count > 1 (Gemini returns one image per call)
    for (let i = 0; i < count; i++) {
      const response = await client.models.generateContent({
        model,
        contents: [{ role: "user", parts: buildContents() }],
        config: {
          responseModalities: ["IMAGE", "TEXT"],
          imageConfig: {
            aspectRatio: sizeToAspectRatio(input.size),
            imageSize: "1K",
          },
        },
      });
      const responseUsage = response.usageMetadata;
      if (responseUsage) {
        const promptTextTokens = tokenCountForModality(responseUsage.promptTokensDetails, "TEXT");
        const promptImageTokens = tokenCountForModality(responseUsage.promptTokensDetails, "IMAGE");
        const candidateTextTokens = tokenCountForModality(responseUsage.candidatesTokensDetails, "TEXT");
        const candidateImageTokens = tokenCountForModality(responseUsage.candidatesTokensDetails, "IMAGE");
        const candidateCount = responseUsage.candidatesTokenCount ?? 0;
        usage = {
          inputTokens: responseUsage.promptTokenCount,
          textInputTokens: promptTextTokens,
          imageInputTokens: promptImageTokens,
          outputTokens: responseUsage.candidatesTokenCount,
          textOutputTokens:
            candidateTextTokens ??
            Math.max(0, candidateCount - (candidateImageTokens ?? candidateCount)),
          imageOutputTokens: candidateImageTokens ?? responseUsage.candidatesTokenCount,
          totalTokens: responseUsage.totalTokenCount,
        };
      }

      const candidates = response.candidates ?? [];
      let found = false;
      for (const candidate of candidates) {
        const parts = candidate.content?.parts ?? [];
        for (const part of parts) {
          if (part.inlineData?.data) {
            mimeType = part.inlineData.mimeType ?? "image/png";
            allImages.push(Buffer.from(part.inlineData.data, "base64"));
            found = true;
            break;
          }
        }
        if (found) break;
      }

      if (!found) {
        throw new GenerationError(
          "Gemini did not return an image. The prompt may have been blocked or the model returned only text. Try adjusting the prompt.",
          502,
          "no_image",
        );
      }
    }

    return {
      images: allImages,
      mimeType,
      model,
      size: input.size ?? "1024x1024",
      quality: input.quality ?? "medium",
      durationMs: Date.now() - startedAt,
      provider: "gemini",
      usage,
    };
  } catch (error) {
    throw describeGeminiError(error);
  }
}
