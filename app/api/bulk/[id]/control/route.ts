import { NextResponse } from "next/server";
import {
  errorResponse,
  firstIssue,
  logServerError,
  readJson,
  requireBulkApiUser
} from "@/lib/api";
import { finalizeCancelledJob, uploadApprovedItems } from "@/lib/bulk-control";
import { STOPPED_CONFIRMATION_MESSAGE } from "@/lib/catalog-review";
import { dispatchBulkJob } from "@/lib/bulk-dispatch";
import { cancelQueuedBulkJob, isQueueConfigured } from "@/lib/queue";
import { bulkJobControlSchema } from "@/lib/schemas";
import { getBulkJob, saveBulkJob } from "@/lib/store";
import type { BulkJobRecord } from "@/lib/types";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

function leaseActive(job: BulkJobRecord): boolean {
  if (!job.lease) return false;
  const expires = Date.parse(job.lease.expiresAt);
  return Number.isFinite(expires) && expires > Date.now();
}

/**
 * Backend generation controls for one bulk job:
 *  - stop   : STOP GENERATION (after current image / immediate pause)
 *  - resume : RESUME GENERATION (continues the saved pending queue)
 *  - cancel : CANCEL BATCH (terminal, confirmed, optional deletion)
 *  - upload_mode : automatic or manual Cloudflare upload of approved images
 */
export async function POST(request: Request, { params }: RouteContext) {
  const auth = await requireBulkApiUser();
  if (auth.response) return auth.response;
  const { id } = await params;

  const parsed = bulkJobControlSchema.safeParse(await readJson(request));
  if (!parsed.success) return errorResponse(firstIssue(parsed.error), 400);
  const body = parsed.data;
  const now = new Date().toISOString();

  try {
    const job = await getBulkJob(id, auth.userId);
    if (!job) return errorResponse("Bulk job not found.", 404);

    if (body.action === "stop") {
      if (job.status === "paused") {
        return NextResponse.json({ job, alreadyPaused: true, message: STOPPED_CONFIRMATION_MESSAGE });
      }
      if (job.status === "cancelled" || job.status === "completed" || job.status === "completed_with_errors" || job.status === "failed") {
        return errorResponse("This batch is not running.", 409, { code: "not_running", job });
      }
      const mode = body.mode ?? "after_current";
      job.control = {
        ...(job.control ?? {}),
        stopMode: mode,
        stopRequested: true,
        stopRequestedAt: job.control?.stopRequestedAt ?? now,
      };
      job.status = "pause_requested";
      job.updatedAt = now;
      job.error = undefined;
      await saveBulkJob(job);
      return NextResponse.json({
        job,
        message: STOPPED_CONFIRMATION_MESSAGE,
        note:
          mode === "immediate"
            ? "Immediate pause: no new generation requests will be scheduled. A request that is already running cannot be cancelled by the provider and will be saved safely for review."
            : "Stop after current image: the product being generated will finish and be saved, then the batch pauses before the next product.",
      });
    }

    if (body.action === "resume") {
      if (job.status !== "paused" && job.status !== "pause_requested") {
        return errorResponse("Only a paused batch can be resumed.", 409, { code: "not_paused", job });
      }
      if (!isQueueConfigured()) {
        return errorResponse(
          "Bulk catalog needs a Redis queue. Set REDIS_URL and start the worker with npm run worker.",
          503,
          { code: "queue_not_configured" },
        );
      }
      const previous = { status: job.status, control: { ...(job.control ?? {}) } };
      job.control = {
        ...(job.control ?? {}),
        stopRequested: false,
        stopMode: undefined,
        resumedAt: now,
      };
      job.status = "resuming";
      job.error = undefined;
      job.updatedAt = now;
      await saveBulkJob(job);
      try {
        await dispatchBulkJob(job.id, { force: true });
      } catch (error) {
        logServerError("enqueue resumed bulk job", error);
        job.status = previous.status;
        job.control = previous.control;
        job.updatedAt = new Date().toISOString();
        await saveBulkJob(job);
        return errorResponse(
          "The Redis queue could not be reached. The batch is still paused; try resuming again.",
          503,
          { code: "queue_unreachable", job },
        );
      }
      return NextResponse.json({ job, message: "Generation has been resumed. Completed products are not regenerated." });
    }

    if (body.action === "cancel") {
      if (!body.confirm) {
        return errorResponse("Cancelling the batch must be confirmed.", 400, { code: "confirm_required" });
      }
      if (job.status === "cancelled") return NextResponse.json({ job });
      if (job.status === "completed" || job.status === "completed_with_errors" || job.status === "failed") {
        return errorResponse("This batch has already finished and cannot be cancelled.", 409, {
          code: "already_finished",
          job,
        });
      }
      const previousStatus = job.status;
      const workerOwnsJob =
        (previousStatus === "processing" || previousStatus === "resuming" || previousStatus === "pause_requested") &&
        leaseActive(job);
      job.control = {
        ...(job.control ?? {}),
        cancelRequested: true,
        cancelRequestedAt: now,
        deleteCompletedOnCancel: body.deleteCompleted === true,
        stopRequested: false,
      };
      job.status = "cancelling";
      job.updatedAt = now;
      await saveBulkJob(job);

      if (workerOwnsJob) {
        return NextResponse.json({
          job,
          finalizing: true,
          message:
            "Cancelling the batch. The current safe point will stop all future processing; completed images are preserved unless you chose to delete them.",
        });
      }

      await cancelQueuedBulkJob(job.id);
      await finalizeCancelledJob(job);
      return NextResponse.json({
        job,
        finalizing: false,
        message:
          body.deleteCompleted === true
            ? "The batch has been cancelled and the generated images were deleted. Original uploaded images are untouched."
            : "The batch has been cancelled. Already completed images were preserved.",
      });
    }

    if (body.action === "upload_mode") {
      if (!body.uploadMode) {
        return errorResponse("Choose an upload mode: auto or manual.", 400);
      }
      job.uploadMode = body.uploadMode;
      job.updatedAt = now;
      await saveBulkJob(job);
      let upload = null;
      if (body.uploadMode === "auto") {
        upload = await uploadApprovedItems(job);
      }
      return NextResponse.json({
        job,
        upload,
        message:
          body.uploadMode === "auto"
            ? "Approved images are uploaded to Cloudflare R2 automatically."
            : "Approved images will only be uploaded when you start the upload manually.",
      });
    }

    return errorResponse("Unknown action.", 400);
  } catch (error) {
    logServerError(`bulk job ${body.action}`, error);
    return errorResponse("The batch control could not be applied.", 500);
  }
}
