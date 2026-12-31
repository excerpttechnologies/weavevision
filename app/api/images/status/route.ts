import { NextResponse } from "next/server";
import { errorResponse, logServerError, requireApiUser } from "@/lib/api";
import {
  checkGeminiImageConnection,
  describeGeminiError,
  geminiImageModel,
  hasGeminiKey,
} from "@/lib/gemini";
import {
  checkOpenAIImageConnection,
  describeOpenAIError,
  hasOpenAIKey,
  imageModel,
} from "@/lib/openai";
import { rateLimit } from "@/lib/rate-limit";
import type { AiProvider } from "@/lib/types";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const auth = await requireApiUser();
  if (auth.response) return auth.response;

  const limit = rateLimit(`image-status:${auth.userId}`, 12, 60_000);
  if (!limit.ok) {
    return errorResponse(
      `Connection checks are rate limited. Try again in ${limit.retryAfterSeconds} seconds.`,
      429,
      { code: "app_rate_limit", retryAfterSeconds: limit.retryAfterSeconds },
    );
  }

  // The UI may pass ?provider=gemini to check a specific provider.
  const url = new URL(request.url);
  const requestedProvider = url.searchParams.get("provider") as AiProvider | null;
  const provider: AiProvider =
    requestedProvider === "openai" || requestedProvider === "gemini"
      ? requestedProvider
      : ((process.env.DEFAULT_AI_PROVIDER?.trim().toLowerCase() as AiProvider | undefined) ?? "openai");

  if (provider === "gemini") {
    if (!hasGeminiKey()) {
      return errorResponse(
        "GEMINI_API_KEY is not set on the server. Add it to .env and restart.",
        503,
        { code: "missing_api_key", provider: "gemini", imageModel: geminiImageModel() },
      );
    }
    try {
      await checkGeminiImageConnection();
      return NextResponse.json({
        status: "connected",
        provider: "gemini",
        imageModel: geminiImageModel(),
        message:
          "The Gemini API key and configured image model are reachable. Credits and quotas are checked during generation.",
      });
    } catch (error) {
      const friendly = describeGeminiError(error);
      logServerError("gemini connection check", error);
      return errorResponse(friendly.message, friendly.status, {
        code: friendly.code,
        provider: "gemini",
        imageModel: geminiImageModel(),
      });
    }
  }

  // Default: OpenAI
  if (!hasOpenAIKey()) {
    return errorResponse(
      "OPENAI_API_KEY is not set on the server. Add it to .env and restart.",
      503,
      { code: "missing_api_key", provider: "openai", imageModel: imageModel() },
    );
  }
  try {
    await checkOpenAIImageConnection();
    return NextResponse.json({
      status: "connected",
      provider: "openai",
      imageModel: imageModel(),
      message:
        "The server API key and configured image model are reachable. Credits and budgets are checked during generation.",
    });
  } catch (error) {
    const friendly = describeOpenAIError(error);
    logServerError("image connection check", error);
    return errorResponse(friendly.message, friendly.status, {
      code: friendly.code,
      provider: "openai",
      imageModel: imageModel(),
    });
  }
}
