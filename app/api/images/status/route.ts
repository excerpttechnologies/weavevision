import { NextResponse } from "next/server";
import { errorResponse, logServerError, requireApiUser } from "@/lib/api";
import {
  checkOpenAIImageConnection,
  describeOpenAIError,
  imageModel,
} from "@/lib/openai";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

export async function GET() {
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

  try {
    await checkOpenAIImageConnection();
    return NextResponse.json({
      status: "connected",
      imageModel: imageModel(),
      message: "The server API key and configured image model are reachable. Credits and budgets are checked during generation.",
    });
  } catch (error) {
    const friendly = describeOpenAIError(error);
    logServerError("image connection check", error);
    return errorResponse(friendly.message, friendly.status, {
      code: friendly.code,
      imageModel: imageModel(),
    });
  }
}
