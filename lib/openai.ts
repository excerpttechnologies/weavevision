import OpenAI, { toFile } from "openai";
import type { ProductAttributes, TokenUsage } from "./types";

export class OpenAIConfigError extends Error {}
export class GenerationError extends Error {
  status: number;
  code?: string;
  retryAfterSeconds?: number;
  constructor(message: string, status = 502, code?: string, retryAfterSeconds?: number) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function imageModel(): string {
  return process.env.OPENAI_IMAGE_MODEL?.trim() || "gpt-image-2.6-sunburst";
}

export function visionModel(): string {
  return process.env.OPENAI_VISION_MODEL?.trim() || "gpt-6.2-sol";
}

export function hasOpenAIKey(): boolean {
  return Boolean(process.env.OPENAI_API_KEY?.trim());
}

let client: OpenAI | null = null;
let clientApiKey: string | null = null;

function getClient(): OpenAI {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    throw new OpenAIConfigError(
      "OPENAI_API_KEY is not set in the server environment. Add it to .env and restart the server to generate images.",
    );
  }
  if (!client || clientApiKey !== apiKey) {
    client = new OpenAI({
      apiKey,
      timeout: 240_000,
      // Ambiguous failures must not be retried automatically: a retry can charge twice.
      maxRetries: 0,
    });
    clientApiKey = apiKey;
  }
  return client;
}

export async function checkOpenAIImageConnection(): Promise<void> {
  await getClient().models.retrieve(imageModel());
}

export function redactError(message: string): string {
  const key = process.env.OPENAI_API_KEY;
  if (!key) return message;
  return message.split(key).join("[redacted]");
}

export function describeOpenAIError(error: unknown): GenerationError {
  if (error instanceof GenerationError) return error;
  if (error instanceof OpenAIConfigError) return new GenerationError(error.message, 503, "missing_api_key");

  if (error instanceof OpenAI.APIError) {
    const raw = `${error.message}`;
    let message = redactError(raw || "The image service returned an error.");
    let status = error.status ?? 502;
    const code = error.code ?? undefined;
    let retryAfterSeconds: number | undefined;

    if (status === 401) {
      message = "OpenAI rejected the API key. Check OPENAI_API_KEY on the server.";
      status = 503;
    } else if (status === 403 || (status === 404 && code === "model_not_found")) {
      message = `The configured OpenAI image model (${imageModel()}) is not available to this API project. Check model access and OPENAI_IMAGE_MODEL.`;
    } else if (status === 429) {
      if (code === "credit_balance_exhausted") {
        message = "The OpenAI project has exhausted its available API credits. Add credits to the project, then try again.";
      } else if (code === "billing_hard_limit_reached" || code === "project_budget_exceeded") {
        message = "The OpenAI project's spending limit has been reached. Raise the project budget or try again after it resets.";
      } else if (code === "insufficient_quota") {
        message = "OpenAI reports insufficient quota. Check the project's available credits and spending limit.";
      } else if (code === "rate_limit_exceeded") {
        message = "OpenAI temporarily rate-limited this request.";
        const retryAfter = error.headers?.get("retry-after");
        const retrySeconds = retryAfter ? Number.parseFloat(retryAfter) : Number.NaN;
        if (Number.isFinite(retrySeconds) && retrySeconds > 0) {
          retryAfterSeconds = Math.ceil(retrySeconds);
        }
      } else {
        message = `OpenAI returned HTTP 429${code ? ` (${code})` : ""}. Check project billing, spending limits, and request rate limits.`;
      }
    } else if (status === 400) {
      message = `The image request was rejected: ${message}`;
    } else if (status === 408 || status === 504) {
      message = "The image generation timed out. The result was not used and no image was billed by this app.";
      status = 504;
    } else if (status >= 500) {
      message = "OpenAI had a temporary problem. The request may have failed before an image was produced.";
    }
    return new GenerationError(message, status, code, retryAfterSeconds);
  }

  if (error instanceof Error) {
    if (error.name === "AbortError" || error.name === "APIConnectionTimeoutError") {
      return new GenerationError("The request timed out before an image was returned.", 504, "timeout");
    }
    if (redactError(error.message).includes("fetch failed")) {
      return new GenerationError("The server could not reach OpenAI. Check the network connection.", 502, "network");
    }
    return new GenerationError(redactError(error.message || "Image generation failed."), 502);
  }
  return new GenerationError("Image generation failed for an unknown reason.", 502);
}

const ATTRIBUTE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    category: { type: "string" },
    primaryColor: { type: "string" },
    secondaryColor: { type: "string" },
    borderColor: { type: "string" },
    borderDesign: { type: "string" },
    palluColor: { type: "string" },
    palluDesign: { type: "string" },
    motifs: { type: "string" },
    patternType: { type: "string" },
    fabricTexture: { type: "string" },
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
} as const;

export async function analyzeProduct(
  imageDataUrls: string[],
  categoryHint?: string,
  erpDescription?: string,
): Promise<{ attributes: ProductAttributes; usage?: TokenUsage; model: string }> {
  const model = visionModel();
  const openai = getClient();
  try {
    const response = await openai.responses.create({
      model,
      input: [
        {
          role: "user",
          content: [
            {
              type: "input_text",
              text: [
                "You are a careful Indian textile product analyst.",
                "Look at the supplied garment or fabric photograph and describe only what is clearly visible.",
                "Do not guess fabric composition. Use an empty string when a field is not visible.",
                categoryHint ? `The user says the category is ${categoryHint}.` : "",
                erpDescription
                  ? `The ERP record describes this product as "${erpDescription}". Use that only to understand the intended product type; describe only what is visibly present in the photographs. If the visible product clearly differs (for example colour or fibre), report the visible attributes accurately.`
                  : "",
                "Return concise attribute values: colours as plain colour names, designs as short phrases, and no marketing language.",
              ]
                .filter(Boolean)
                .join(" "),
            },
            ...imageDataUrls.map((url) => ({
              type: "input_image" as const,
              image_url: url,
              detail: "high" as const,
            })),
          ],
        },
      ],
      text: {
        format: {
          type: "json_schema",
          name: "product_attributes",
          strict: true,
          schema: ATTRIBUTE_SCHEMA,
        },
      },
    });

    const parsed = JSON.parse(response.output_text || "{}") as ProductAttributes;
    const usage = response.usage;
    return {
      attributes: parsed,
      model,
      usage: usage
        ? {
            inputTokens: usage.input_tokens,
            outputTokens: usage.output_tokens,
            totalTokens: usage.total_tokens,
          }
        : undefined,
    };
  } catch (error) {
    throw describeOpenAIError(error);
  }
}

export type GenerationInput = {
  images: { buffer: Buffer; contentType: string; filename: string }[];
  prompt: string;
  model: string;
  size: string;
  quality: "low" | "medium" | "high" | "xhigh" | "max";
  count: number;
};

export type GenerationOutput = {
  images: Buffer[];
  usage: TokenUsage;
  revisedPrompt?: string;
  model: string;
  size: string;
  quality: string;
  durationMs: number;
};

export async function generateProductImages(input: GenerationInput): Promise<GenerationOutput> {
  const openai = getClient();
  const startedAt = Date.now();

  try {
    const files = await Promise.all(
      input.images.map((image) =>
        toFile(image.buffer, image.filename, { type: image.contentType }),
      ),
    );

    const params = {
      model: input.model,
      prompt: input.prompt,
      n: Math.min(4, Math.max(1, input.count)),
      size: input.size,
      quality: input.quality,
      output_format: "jpeg" as const,
      output_compression: 92,
    };

    const response = files.length
      ? await openai.images.edit({
          ...params,
          image: files.length === 1 ? files[0] : files,
        })
      : await openai.images.generate(params);

    const images = (response.data ?? [])
      .map((item) => item.b64_json)
      .filter((value): value is string => Boolean(value))
      .map((value) => Buffer.from(value, "base64"));

    if (!images.length) {
      throw new GenerationError("OpenAI returned no image. Try again with a different template.", 502, "no_image");
    }

    const rawUsage = response.usage;

    const usage: TokenUsage = {
      inputTokens: rawUsage?.input_tokens,
      textInputTokens: rawUsage?.input_tokens_details?.text_tokens,
      imageInputTokens: rawUsage?.input_tokens_details?.image_tokens,
      outputTokens: rawUsage?.output_tokens,
      imageOutputTokens: rawUsage?.output_tokens_details?.image_tokens,
      textOutputTokens: rawUsage?.output_tokens_details?.text_tokens,
      totalTokens: rawUsage?.total_tokens,
    };

    return {
      images,
      usage,
      revisedPrompt: response.data?.[0]?.revised_prompt ?? undefined,
      model: input.model,
      size: input.size,
      quality: input.quality,
      durationMs: Date.now() - startedAt,
    };
  } catch (error) {
    throw describeOpenAIError(error);
  }
}
