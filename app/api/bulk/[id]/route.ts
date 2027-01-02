import { NextResponse } from "next/server";
import {
  errorResponse,
  firstIssue,
  logServerError,
  readJson,
  requireBulkApiUser
} from "@/lib/api";
import { ERP_MATCH_CODES } from "@/lib/catalog-automation";
import { bulkManualDescriptionSchema } from "@/lib/schemas";
import {
  catalogProductId,
  getBulkJob,
  getCatalogProduct,
  saveBulkJob,
  saveCatalogProduct,
} from "@/lib/store";
import type { ErpMatchStatus } from "@/lib/types";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: RouteContext) {
  const auth = await requireBulkApiUser();
  if (auth.response) return auth.response;
  const { id } = await params;
  try {
    const job = await getBulkJob(id, auth.userId);
    if (!job) return errorResponse("Bulk job not found.", 404);
    return NextResponse.json({ job });
  } catch (error) {
    logServerError("read bulk job", error);
    return errorResponse("The bulk job could not be loaded.", 500);
  }
}

/**
 * Manual product description entry for a product flagged for review because
 * its ERP record is missing, has no Print Description or is conflicting.
 * A typed description becomes the approved identity for future generation.
 */
export async function PATCH(request: Request, { params }: RouteContext) {
  const auth = await requireBulkApiUser();
  if (auth.response) return auth.response;
  const { id } = await params;

  const parsed = bulkManualDescriptionSchema.safeParse(await readJson(request));
  if (!parsed.success) return errorResponse(firstIssue(parsed.error), 400);
  const { itemId } = parsed.data;
  const description = parsed.data.manualDescription.trim();

  try {
    const job = await getBulkJob(id, auth.userId);
    if (!job) return errorResponse("Bulk job not found.", 404);

    const item = job.items.find((entry) => entry.id === itemId);
    if (!item) return errorResponse("This product was not found in the job.", 404);

    const now = new Date().toISOString();
    // Requeue only while the worker has not started the job yet. A running job
    // already holds its items in memory; the worker merges saved descriptions
    // instead of overwriting them, and the product is picked up on the next
    // automation run for the folder.
    let requeued = false;
    if (description) {
      item.manualDescription = description;
      item.erpMatchStatus = "manual";
      item.erpMatchCode = ERP_MATCH_CODES.manual;
      item.reviewRequired = false;
      item.reviewReason = undefined;
      item.error = undefined;

      if (item.status === "needs_review" && job.status === "queued") {
        item.status = "queued";
        job.needsReviewItems = Math.max(0, (job.needsReviewItems ?? 0) - 1);
        requeued = true;
      } else if (item.status === "needs_review" && job.status === "processing") {
        item.reviewReason =
          "Manual description saved while this job is running. Run the automation again for this folder to generate this product.";
      }
    } else {
      item.manualDescription = undefined;
      if (item.erpMatchStatus === "manual") {
        const fallbackStatus: ErpMatchStatus = item.erp?.printDescription
          ? "matched"
          : item.erp
            ? "print_description_missing"
            : "not_found";
        item.erpMatchStatus = fallbackStatus;
        item.erpMatchCode =
          fallbackStatus === "matched"
            ? ERP_MATCH_CODES.matched
            : fallbackStatus === "print_description_missing"
              ? ERP_MATCH_CODES.print_description_missing
              : ERP_MATCH_CODES.not_found;
      }
    }

    job.updatedAt = now;
    await saveBulkJob(job);

    if (item.sourceFolder && item.sourceProductKey) {
      const registryId = catalogProductId(auth.userId, item.sourceFolder, item.sourceProductKey);
      const existing = await getCatalogProduct(registryId);
      if (existing) {
        await saveCatalogProduct({
          ...existing,
          manualDescription: item.manualDescription,
          erpMatchStatus: item.erpMatchStatus,
          erpMatchCode: item.erpMatchCode,
          reviewReason: item.reviewReason,
          status: item.status === "queued" ? "pending" : existing.status,
          error: item.status === "queued" ? undefined : existing.error,
          updatedAt: now,
        });
      }
    }

    return NextResponse.json({ job, requeued });
  } catch (error) {
    logServerError("update bulk job item description", error);
    return errorResponse("The product description could not be saved.", 500);
  }
}
