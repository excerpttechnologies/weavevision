import { NextResponse } from "next/server";
import {
  errorResponse,
  firstIssue,
  readJson,
  requireApiUser,
} from "@/lib/api";
import { executeGeneration } from "@/lib/generation-core";
import { SUBJECTS } from "@/lib/options";
import { hasOpenAIKey, imageModel } from "@/lib/openai";
import {
  acquireGenerationLock,
  rateLimit,
  releaseGenerationLock,
  withGenerationLock,
} from "@/lib/rate-limit";
import { generateSchema } from "@/lib/schemas";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request: Request) {
  const auth = await requireApiUser();
  if (auth.response) return auth.response;

  const limit = rateLimit(`generate:${auth.userId}`, 12, 10 * 60_000);
  if (!limit.ok) {
    return errorResponse(
      `Generation is rate limited. Try again in ${limit.retryAfterSeconds} seconds.`,
      429,
      { code: "app_rate_limit", retryAfterSeconds: limit.retryAfterSeconds },
    );
  }

  const parsed = generateSchema.safeParse(await readJson(request));
  if (!parsed.success) return errorResponse(firstIssue(parsed.error), 400);
  const body = parsed.data;

  if (!hasOpenAIKey()) {
    return errorResponse(
      "OPENAI_API_KEY is not set on the server. Add it to .env and restart to generate live images.",
      503,
      { code: "missing_api_key" },
    );
  }

  const lockKey = `${auth.userId}:${body.requestId}`;
  if (!acquireGenerationLock(lockKey)) {
    return errorResponse("This generation is already running. Wait for it to finish.", 409);
  }

  try {
    return await withGenerationLock(`generate-user:${auth.userId}`, async () => {
      const result = await executeGeneration(auth.userId, body);
      if (!result.ok) {
        const response = errorResponse(result.error, result.status, {
          code: result.code,
          generationId: result.generationId,
          retryAfterSeconds: result.retryAfterSeconds,
        });
        if (result.retryAfterSeconds) {
          response.headers.set("Retry-After", String(result.retryAfterSeconds));
        }
        return response;
      }
      return NextResponse.json(
        { generation: result.generation, ...(result.duplicate ? { duplicate: true } : {}) },
        { status: result.duplicate ? 200 : 201 },
      );
    });
  } finally {
    releaseGenerationLock(lockKey);
  }
}

export async function GET() {
  return NextResponse.json({
    models: SUBJECTS,
    imageModel: imageModel(),
  });
}
