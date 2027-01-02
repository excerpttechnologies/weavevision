import { NextResponse } from "next/server";
import {
  errorResponse,
  firstIssue,
  logServerError,
  readJson,
  requireBulkApiUser
} from "@/lib/api";
import { erpCatalogStatus } from "@/lib/erp";
import { createExcelBatchJobs, summarizeExcelBatch } from "@/lib/excel-jobs";
import { geminiImageModel, hasGeminiKey } from "@/lib/gemini";
import { hasOpenAIKey, imageModel } from "@/lib/openai";
import { isQueueConfigured } from "@/lib/queue";
import { rateLimit } from "@/lib/rate-limit";
import { bulkExcelJobCreateSchema } from "@/lib/schemas";
import { isR2Configured } from "@/lib/storage";
import type { AiProvider } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * Starts an Excel barcode batch. Large selections are split into bounded child
 * jobs (<= 25 products each) handled by the existing Redis/BullMQ worker.
 * Paid generation requires an explicit confirmation flag in the request body.
 */
export async function POST(request: Request) {
  const auth = await requireBulkApiUser();
  if (auth.response) return auth.response;

  const limit = rateLimit(`bulk-excel:${auth.userId}`, 10, 10 * 60_000);
  if (!limit.ok) {
    return errorResponse(
      `Too many Excel batches. Try again in ${limit.retryAfterSeconds} seconds.`,
      429,
    );
  }

  const parsed = bulkExcelJobCreateSchema.safeParse(await readJson(request));
  if (!parsed.success) return errorResponse(firstIssue(parsed.error), 400);
  const body = parsed.data;

  if (!isQueueConfigured()) {
    return errorResponse(
      "Bulk catalog needs a Redis queue. Set REDIS_URL in .env, restart the app, and start the worker with npm run worker.",
      503,
      { code: "queue_not_configured" },
    );
  }

  if (!isR2Configured()) {
    return errorResponse(
      "Cloudflare R2 is not configured on the server. Set the R2 bucket credentials and public URL, then restart the app and worker.",
      503,
      { code: "r2_not_configured" },
    );
  }

  const erpStatus = await erpCatalogStatus();
  if (!erpStatus.available) {
    return errorResponse(
      erpStatus.message ??
        "The Woven Essence ERP database is unavailable. ERP-dependent processing is paused until the connection is restored.",
      503,
      { code: "erp_unavailable" },
    );
  }

  const resolvedProvider: AiProvider =
    body.provider ??
    ((process.env.DEFAULT_AI_PROVIDER?.trim().toLowerCase() as AiProvider | undefined) ?? "openai");
  if (resolvedProvider !== "openai" && resolvedProvider !== "gemini") {
    return errorResponse(
      `Invalid AI provider "${resolvedProvider}". Must be "openai" or "gemini".`,
      400,
      { code: "invalid_provider" },
    );
  }

  const missingKey = resolvedProvider === "gemini" ? !hasGeminiKey() : !hasOpenAIKey();
  if (missingKey) {
    const envName = resolvedProvider === "gemini" ? "GEMINI_API_KEY" : "OPENAI_API_KEY";
    return errorResponse(
      `${envName} is not set on the server. Add it to .env, restart the app and the worker, then start the batch again.`,
      503,
      { code: "missing_api_key", provider: resolvedProvider },
    );
  }

  try {
    const result = await createExcelBatchJobs(auth.userId, body, {
      provider: resolvedProvider,
      model: resolvedProvider === "gemini" ? geminiImageModel() : imageModel(),
    });
    if (!result.ok) {
      return errorResponse(result.error, result.status, {
        code: result.code,
        ...(result.extra ?? {}),
      });
    }
    return NextResponse.json(
      {
        ok: true,
        batchId: result.batchId,
        jobs: result.jobs,
        duplicate: result.duplicate,
        skippedBarcodes: result.skippedBarcodes,
        estimatedCostUsd: result.estimatedCostUsd,
        summary: summarizeExcelBatch(result.jobs),
      },
      { status: result.duplicate ? 200 : 201 },
    );
  } catch (error) {
    logServerError("create excel barcode batch", error);
    return errorResponse("The Excel barcode batch could not be created.", 500);
  }
}
