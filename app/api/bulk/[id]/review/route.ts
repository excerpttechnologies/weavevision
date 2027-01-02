import { NextResponse } from "next/server";
import {
  errorResponse,
  firstIssue,
  logServerError,
  readJson,
  requireBulkApiUser
} from "@/lib/api";
import { removeUploadedItem, uploadApprovedItems } from "@/lib/bulk-control";
import {
  activeVersion,
  approveItemVersion,
  findVersion,
  isValidVersionForApproval,
  rejectionReasonLabel,
  rejectItem,
  requestItemRegeneration,
} from "@/lib/catalog-review";
import { dispatchBulkJob, dispatchRegenerationJob } from "@/lib/bulk-dispatch";
import { isQueueConfigured } from "@/lib/queue";
import { bulkJobReviewSchema } from "@/lib/schemas";
import { getBulkJob, saveBulkJob } from "@/lib/store";
import type { BulkItem, BulkJobRecord } from "@/lib/types";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

function findItem(job: BulkJobRecord, itemId: string): BulkItem | undefined {
  return job.items.find((item) => item.id === itemId);
}

type RetryQueueResult = { ok: true; queued: boolean } | { ok: false; response: NextResponse };

/**
 * Queues one failed / needs-review / skipped product as a fresh attempt.
 * Bumping retryCount gives the worker a new request identity so the failed
 * paid request is never silently reused.
 */
async function queueItemRetry(
  job: BulkJobRecord,
  item: BulkItem,
  now: string,
): Promise<RetryQueueResult> {
  if (item.status === "processing") {
    return {
      ok: false,
      response: errorResponse("This product is currently processing. Wait for it to finish or stop the batch first.", 409, {
        code: "item_processing",
        job,
      }),
    };
  }
  if (job.status === "cancelled" || job.status === "cancelling") {
    return {
      ok: false,
      response: errorResponse("This batch was cancelled. Start a new batch for these barcodes instead.", 409, {
        code: "job_cancelled",
        job,
      }),
    };
  }
  if (job.status === "processing" || job.status === "resuming" || job.status === "pause_requested") {
    return {
      ok: false,
      response: errorResponse("The batch is still running. Pause or stop it, then retry this product.", 409, {
        code: "job_active",
        job,
      }),
    };
  }

  const previousItemStatus = item.status;
  const previousItemError = item.error;
  const previousRetryCount = item.retryCount ?? 0;
  item.status = "queued";
  item.error = undefined;
  item.stage = undefined;
  item.reviewRequired = false;
  item.reviewReason = undefined;
  item.retryCount = previousRetryCount + 1;
  item.lastRegenerationError = undefined;
  item.regenerateRequested = false;
  item.regenerateReason = undefined;
  item.regenerateRequestedAt = undefined;

  const previousJob = {
    status: job.status,
    control: job.control ? { ...job.control } : undefined,
    error: job.error,
    finishedAt: job.finishedAt,
    lease: job.lease,
  };
  if (job.status === "paused") {
    job.control = {
      ...(job.control ?? {}),
      stopRequested: false,
      stopMode: undefined,
      resumedAt: now,
    };
    job.status = "resuming";
  } else {
    job.control = {};
    job.status = "queued";
    job.lease = undefined;
    job.finishedAt = undefined;
  }
  job.error = undefined;
  job.updatedAt = now;
  await saveBulkJob(job);

  let queued = false;
  if (isQueueConfigured()) {
    try {
      await dispatchBulkJob(job.id, { force: true });
      queued = true;
    } catch (error) {
      logServerError("enqueue retry", error);
      item.status = previousItemStatus;
      item.error = previousItemError;
      item.retryCount = previousRetryCount;
      job.status = previousJob.status;
      job.control = previousJob.control;
      job.error = previousJob.error;
      job.finishedAt = previousJob.finishedAt;
      job.lease = previousJob.lease;
      job.updatedAt = new Date().toISOString();
      await saveBulkJob(job);
      return {
        ok: false,
        response: errorResponse(
          "The Redis queue could not be reached. The product was not retried; try again once the queue is reachable.",
          503,
          { code: "queue_unreachable", job },
        ),
      };
    }
  }
  return { ok: true, queued };
}

/**
 * Human review endpoint for one product of a bulk job:
 *  - approve       : APPROVE the generated version (eligible for R2 upload/export)
 *  - reject        : REJECT with an optional reason (excluded from exports)
 *  - regenerate    : REGENERATE from the original source, preserving the old image
 *  - remove_upload : explicit removal of a previously uploaded Cloudflare R2 object
 */
export async function POST(request: Request, { params }: RouteContext) {
  const auth = await requireBulkApiUser();
  if (auth.response) return auth.response;
  const { id } = await params;

  const parsed = bulkJobReviewSchema.safeParse(await readJson(request));
  if (!parsed.success) return errorResponse(firstIssue(parsed.error), 400);
  const body = parsed.data;
  const now = new Date().toISOString();

  try {
    const job = await getBulkJob(id, auth.userId);
    if (!job) return errorResponse("Bulk job not found.", 404);
    const item = findItem(job, body.itemId);
    if (!item) return errorResponse("Product not found in this batch.", 404, { code: "item_not_found" });

    if (body.action === "approve") {
      if (body.versionId && !findVersion(item, body.versionId)) {
        return errorResponse("That generated version no longer exists. Refresh the batch and try again.", 404, {
          code: "version_not_found",
          job,
        });
      }
      const target =
        (body.versionId ? findVersion(item, body.versionId) : undefined) ?? activeVersion(item);
      const valid = isValidVersionForApproval(item, target);
      if (!valid.ok) {
        return NextResponse.json(
          { error: valid.error, code: valid.code, job },
          { status: valid.code === "fidelity_failed" ? 409 : 400 },
        );
      }
      try {
        approveItemVersion(item, target?.id);
      } catch (error) {
        return errorResponse(error instanceof Error ? error.message : "This image cannot be approved.", 409, {
          job,
        });
      }
      job.updatedAt = now;
      await saveBulkJob(job);

      let upload = null;
      if (job.uploadMode === "auto") {
        upload = await uploadApprovedItems(job, { itemIds: [item.id] });
      }
      return NextResponse.json({
        job,
        upload,
        message:
          job.uploadMode === "auto"
            ? "Image approved. It is eligible for export and was queued for Cloudflare R2 upload."
            : "Image approved. It is eligible for export and Cloudflare R2 upload.",
      });
    }

    if (body.action === "reject") {
      rejectItem(item, body.reason, body.note);
      job.updatedAt = now;
      await saveBulkJob(job);
      const label = rejectionReasonLabel(body.reason);
      return NextResponse.json({
        job,
        message: item.uploadFlagged
          ? `Image rejected${label ? ` (${label})` : ""}. It was already uploaded to Cloudflare R2 — the file was kept and flagged for review or explicit removal.`
          : `Image rejected${label ? ` (${label})` : ""}. It is excluded from approved exports and uploads. You can regenerate it any time.`,
      });
    }

    if (body.action === "regenerate") {
      if (item.status === "processing") {
        return errorResponse("This product is currently processing. Wait for it to finish or stop the batch first.", 409, {
          code: "item_processing",
          job,
        });
      }
      if (item.reviewStatus === "approved") {
        return errorResponse(
          "This image is approved. Reject it first if you want a replacement so the approved image is never overwritten.",
          409,
          { code: "approved_locked", job },
        );
      }
      const hasGeneratedImage = Boolean(activeVersion(item) || item.generatedImageUrl);
      if (!hasGeneratedImage) {
        // A product that failed before producing an image has nothing to
        // replace: REGENERATE queues it as a fresh attempt instead of failing
        // with "no generated image to replace".
        if (item.status === "failed" || item.status === "needs_review" || item.status === "skipped") {
          const retried = await queueItemRetry(job, item, now);
          if (!retried.ok) return retried.response;
          return NextResponse.json({
            job,
            queued: retried.queued,
            message: retried.queued
              ? "Regeneration queued. This product had no generated image yet, so it runs as a fresh attempt."
              : "Regeneration saved. It will run as soon as the queue worker is reachable.",
          });
        }
        return errorResponse("This product does not have a generated image to regenerate yet.", 409, {
          code: "no_generated_image",
          job,
        });
      }
      requestItemRegeneration(item, body.reason);
      job.updatedAt = now;
      await saveBulkJob(job);

      let queued = false;
      if (isQueueConfigured()) {
        try {
          await dispatchRegenerationJob(job.id, item.id);
          queued = true;
        } catch (error) {
          logServerError("enqueue regeneration", error);
        }
      }
      return NextResponse.json({
        job,
        queued,
        message: queued
          ? "Regeneration requested. The previous image is kept until the replacement is ready."
          : "Regeneration requested. It will run as soon as the queue worker is reachable; the previous image is kept until then.",
      });
    }

    if (body.action === "retry") {
      if (item.status !== "failed" && item.status !== "needs_review" && item.status !== "skipped") {
        return errorResponse("Only failed, needs-review or skipped products can be retried.", 409, {
          code: "not_retryable",
          job,
        });
      }
      const retried = await queueItemRetry(job, item, now);
      if (!retried.ok) return retried.response;
      return NextResponse.json({
        job,
        queued: retried.queued,
        message: retried.queued
          ? "Retry queued. Only this product will be processed again."
          : "Retry saved. It will run as soon as the queue worker is reachable.",
      });
    }

    if (body.action === "remove_upload") {
      const result = await removeUploadedItem(item);
      if (!result.ok) {
        return errorResponse(result.error ?? "The Cloudflare R2 file could not be removed.", 409, { job });
      }
      job.updatedAt = now;
      await saveBulkJob(job);
      return NextResponse.json({
        job,
        message: "The uploaded Cloudflare R2 file was removed. The locally generated image is unchanged.",
      });
    }

    return errorResponse("Unknown review action.", 400);
  } catch (error) {
    logServerError(`bulk review ${body.action}`, error);
    return errorResponse("The review action could not be applied.", 500);
  }
}
