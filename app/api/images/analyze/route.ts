import { NextResponse } from "next/server";
import { errorResponse, firstIssue, logServerError, readJson, requireApiUser } from "@/lib/api";
import { ImageValidationError } from "@/lib/image";
import { analyzeProduct, describeOpenAIError, hasOpenAIKey, visionModel } from "@/lib/openai";
import { calculateVisionCost } from "@/lib/pricing";
import { rateLimit } from "@/lib/rate-limit";
import { analyzeSchema } from "@/lib/schemas";
import { getSettings } from "@/lib/store";
import { downloadImageSource } from "@/lib/storage";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: Request) {
  const auth = await requireApiUser();
  if (auth.response) return auth.response;

  if (!hasOpenAIKey()) {
    return errorResponse(
      "OPENAI_API_KEY is not set. Product analysis needs a server API key.",
      503,
      { code: "missing_api_key" },
    );
  }

  const limit = rateLimit(`analyze:${auth.userId}`, 15, 5 * 60_000);
  if (!limit.ok) {
    return errorResponse("Product analysis is rate limited. Wait a few minutes.", 429);
  }

  const parsed = analyzeSchema.safeParse(await readJson(request));
  if (!parsed.success) return errorResponse(firstIssue(parsed.error), 400);

  try {
    const sources = await Promise.all(
      parsed.data.imageUrls.map((url) => downloadImageSource(url)),
    );
    const dataUrls = sources.map(
      (source) => `data:${source.contentType};base64,${source.buffer.toString("base64")}`,
    );
    const result = await analyzeProduct(dataUrls, parsed.data.category);
    const costUsd = calculateVisionCost(
      result.usage ? { input_tokens: result.usage.inputTokens, output_tokens: result.usage.outputTokens } : undefined,
      result.model || visionModel(),
    );
    const settings = await getSettings(auth.userId);
    return NextResponse.json({
      attributes: result.attributes,
      usage: result.usage,
      model: result.model,
      costUsd,
      costInr: costUsd * settings.usdToInr,
      isEstimate: false,
    });
  } catch (error) {
    if (error instanceof ImageValidationError) {
      return errorResponse(error.message, 400);
    }
    const friendly = describeOpenAIError(error);
    logServerError("analyze", error);
    return errorResponse(friendly.message, friendly.status, { code: friendly.code });
  }
}
