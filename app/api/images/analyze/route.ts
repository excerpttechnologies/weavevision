import { NextResponse } from "next/server";
import { errorResponse, firstIssue, logServerError, readJson, requireStudioApiUser } from "@/lib/api";
import {
  analyzeProductWithGemini,
  describeGeminiError,
  geminiVisionModel,
  hasGeminiKey,
} from "@/lib/gemini";
import { ImageValidationError } from "@/lib/image";
import {
  analyzeProduct,
  describeOpenAIError,
  hasOpenAIKey,
  visionModel,
} from "@/lib/openai";
import { calculateVisionCost } from "@/lib/pricing";
import { rateLimit } from "@/lib/rate-limit";
import { analyzeSchema } from "@/lib/schemas";
import { getSettings } from "@/lib/store";
import { downloadImageSource } from "@/lib/storage";
import type { AiProvider } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: Request) {
  const auth = await requireStudioApiUser();
  if (auth.response) return auth.response;

  const limit = rateLimit(`analyze:${auth.userId}`, 15, 5 * 60_000);
  if (!limit.ok) {
    return errorResponse("Product analysis is rate limited. Wait a few minutes.", 429);
  }

  const parsed = analyzeSchema.safeParse(await readJson(request));
  if (!parsed.success) return errorResponse(firstIssue(parsed.error), 400);

  // Resolve provider from request body → env default → "openai"
  const bodyRaw = parsed.data as typeof parsed.data & { provider?: string };
  const resolvedProvider: AiProvider =
    (bodyRaw.provider === "gemini" || bodyRaw.provider === "openai"
      ? (bodyRaw.provider as AiProvider)
      : undefined) ??
    ((process.env.DEFAULT_AI_PROVIDER?.trim().toLowerCase() as AiProvider | undefined) ??
      "openai");

  // Validate the selected provider is configured — no silent fallback.
  if (resolvedProvider === "gemini") {
    if (!hasGeminiKey()) {
      return errorResponse(
        "GEMINI_API_KEY is not set on the server. Add it to .env and restart to analyze products with Gemini.",
        503,
        { code: "missing_api_key", provider: "gemini" },
      );
    }
  } else {
    if (!hasOpenAIKey()) {
      return errorResponse(
        "OPENAI_API_KEY is not set on the server. Add it to .env and restart to analyze products with OpenAI.",
        503,
        { code: "missing_api_key", provider: "openai" },
      );
    }
  }

  try {
    const sources = await Promise.all(
      parsed.data.imageUrls.map((url) => downloadImageSource(url)),
    );
    // Convert to data URLs for vision models (both OpenAI and Gemini accept this format)
    const dataUrls = sources.map(
      (source) => `data:${source.contentType};base64,${source.buffer.toString("base64")}`,
    );
    const settings = await getSettings(auth.userId);

    if (resolvedProvider === "gemini") {
      const result = await analyzeProductWithGemini(dataUrls, parsed.data.category);
      // Gemini vision usage is in tokens; cost estimation uses the same structure
      const costUsd = calculateVisionCost(
        result.usage
          ? { input_tokens: result.usage.inputTokens, output_tokens: result.usage.outputTokens }
          : undefined,
        result.model || geminiVisionModel(),
      );
      return NextResponse.json({
        attributes: result.attributes,
        usage: result.usage,
        model: result.model,
        provider: "gemini",
        costUsd,
        costInr: costUsd * settings.usdToInr,
        isEstimate: false,
      });
    }

    // OpenAI path
    const result = await analyzeProduct(dataUrls, parsed.data.category);
    const costUsd = calculateVisionCost(
      result.usage
        ? { input_tokens: result.usage.inputTokens, output_tokens: result.usage.outputTokens }
        : undefined,
      result.model || visionModel(),
    );
    return NextResponse.json({
      attributes: result.attributes,
      usage: result.usage,
      model: result.model,
      provider: "openai",
      costUsd,
      costInr: costUsd * settings.usdToInr,
      isEstimate: false,
    });
  } catch (error) {
    if (error instanceof ImageValidationError) {
      return errorResponse(error.message, 400);
    }
    const friendly =
      resolvedProvider === "gemini"
        ? describeGeminiError(error)
        : describeOpenAIError(error);
    logServerError("analyze", error);
    return errorResponse(friendly.message, friendly.status, {
      code: friendly.code,
      provider: resolvedProvider,
    });
  }
}
