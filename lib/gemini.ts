import { GoogleGenAI } from "@google/genai";
import { GenerationError } from "./openai";

// Re-export so callers can use the same error type for both providers.
export { GenerationError };

export class GeminiConfigError extends Error {}

export function geminiImageModel(): string {
  return process.env.GEMINI_IMAGE_MODEL?.trim() || "gemini-2.0-flash-preview-image-generation";
}

export function hasGeminiKey(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

let geminiClient: GoogleGenAI | null = null;
let geminiClientKey: string | null = null;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new GeminiConfigError(
      "GEMINI_API_KEY is not set in the server environment. Add it to .env and restart the server to generate images with Gemini.",
    );
  }
  if (!geminiClient || geminiClientKey !== apiKey) {
    geminiClient = new GoogleGenAI({ apiKey });
    geminiClientKey = apiKey;
  }
  return geminiClient;
}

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
    const msg = redactGeminiError(error.message || "Gemini image generation failed.");

    // HTTP status codes surfaced in the error message by the Google SDK
    if (msg.includes("401") || msg.toLowerCase().includes("api key not valid")) {
      return new GenerationError(
        "Gemini rejected the API key. Check GEMINI_API_KEY on the server.",
        503,
        "invalid_api_key",
      );
    }
    if (msg.includes("403")) {
      return new GenerationError(
        `The configured Gemini model (${geminiImageModel()}) is not available to this API project. Check model access and GEMINI_IMAGE_MODEL.`,
        503,
        "model_not_found",
      );
    }
    if (msg.includes("404")) {
      return new GenerationError(
        `The configured Gemini model (${geminiImageModel()}) was not found. Verify GEMINI_IMAGE_MODEL.`,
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
        "The Gemini request timed out before an image was returned.",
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
  return new GenerationError("Gemini image generation failed for an unknown reason.", 502);
}

export type GeminiGenerationInput = {
  prompt: string;
  // images are not supported for text-to-image with the current Gemini image model,
  // but we accept the field so the call signature mirrors OpenAI for future use.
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
};

/**
 * Check whether the Gemini API key and model are reachable.
 * Uses a minimal text generation call rather than image generation to avoid
 * consuming quota during a status check.
 */
export async function checkGeminiImageConnection(): Promise<void> {
  const client = getGeminiClient();
  const model = geminiImageModel();
  // A lightweight probe: ask for a text response to avoid image quota consumption.
  // This validates that the key is accepted and the model endpoint is reachable.
  await client.models.generateContent({
    model,
    contents: "ping",
    config: { responseModalities: ["TEXT"] },
  });
}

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

    // Gemini's image-generation model returns one image per call; loop for count > 1.
    for (let i = 0; i < count; i++) {
      const response = await client.models.generateContent({
        model,
        contents: input.prompt,
        config: {
          responseModalities: ["IMAGE", "TEXT"],
        },
      });

      const candidates = response.candidates ?? [];
      let found = false;
      for (const candidate of candidates) {
        const parts = candidate.content?.parts ?? [];
        for (const part of parts) {
          if (part.inlineData?.data) {
            const data = part.inlineData.data;
            mimeType = part.inlineData.mimeType ?? "image/png";
            allImages.push(Buffer.from(data, "base64"));
            found = true;
            break;
          }
        }
        if (found) break;
      }

      if (!found) {
        throw new GenerationError(
          "Gemini did not return an image. Try rephrasing the prompt.",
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
    };
  } catch (error) {
    throw describeGeminiError(error);
  }
}
