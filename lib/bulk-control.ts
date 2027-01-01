import crypto from "node:crypto";
import {
  approvedFolderSegment,
  approvedImageFileName,
  approvedImageUrls,
  itemVersions,
  recalculateJobTotals,
  uploadableApprovedItems,
} from "./catalog-review";
import {
  deleteImageByUrl,
  deleteR2Key,
  downloadImageSource,
  putR2Object,
} from "./storage";
import {
  catalogProductId,
  getBulkJobById,
  getCatalogProduct,
  saveBulkJob,
  saveCatalogProduct,
} from "./store";
import type { BulkItem, BulkJobRecord, BulkJobLease, CatalogProductRecord } from "./types";

/** Unique identity of this worker process, used for the job ownership lease. */
export const WORKER_INSTANCE_ID = `worker-${crypto.randomUUID()}`;
export const LEASE_TTL_MS = 180_000;

function leaseExpiry(now = Date.now()): string {
  return new Date(now + LEASE_TTL_MS).toISOString();
}

function leaseIsActive(job: BulkJobRecord, owner: string, now = Date.now()): boolean {
  const lease = job.lease;
  if (!lease) return false;
  if (lease.owner === owner) return true;
  const expires = Date.parse(lease.expiresAt);
  return Number.isFinite(expires) && expires > now;
}

/**
 * Acquires the exclusive processing lease of a job. Returns the fresh stored
 * job when acquired, or null when another live worker owns it (or it is gone).
 * This is what prevents two workers from processing the same products.
 */
export async function acquireJobLease(
  jobId: string,
  owner: string = WORKER_INSTANCE_ID,
): Promise<BulkJobRecord | null> {
  const job = await getBulkJobById(jobId);
  if (!job) return null;
  if (job.lease && job.lease.owner !== owner && leaseIsActive(job, owner)) return null;
  const now = new Date();
  job.lease = {
    owner,
    heartbeatAt: now.toISOString(),
    expiresAt: leaseExpiry(now.getTime()),
  };
  await saveBulkJob(job);
  return job;
}

/** Renews the lease heartbeat. Only the current owner can renew it. */
export async function renewJobLease(
  jobId: string,
  owner: string = WORKER_INSTANCE_ID,
): Promise<BulkJobLease | null> {
  try {
    const job = await getBulkJobById(jobId);
    if (!job || job.lease?.owner !== owner) return null;
    const now = new Date();
    const lease: BulkJobLease = {
      owner,
      heartbeatAt: now.toISOString(),
      expiresAt: leaseExpiry(now.getTime()),
    };
    job.lease = lease;
    await saveBulkJob(job);
    return lease;
  } catch {
    return null;
  }
}

export async function releaseJobLease(
  jobId: string,
  owner: string = WORKER_INSTANCE_ID,
): Promise<void> {
  try {
    const job = await getBulkJobById(jobId);
    if (!job || job.lease?.owner !== owner) return;
    job.lease = undefined;
    await saveBulkJob(job);
  } catch {
    // The lease expires on its own if the release could not be saved.
  }
}

export async function isLeaseHeldElsewhere(
  job: BulkJobRecord,
  owner: string = WORKER_INSTANCE_ID,
  now = Date.now(),
): Promise<boolean> {
  return Boolean(job.lease && job.lease.owner !== owner && leaseIsActive(job, owner, now));
}

/** Cloudflare R2 key for an approved catalog image (folder-wise when available). */
export function approvedUploadKey(job: BulkJobRecord, item: BulkItem, imageIndex: number): string {
  const folderSegment = item.sourceFolder
    ? approvedFolderSegment(item.sourceFolder)
    : job.id.replace(/^bulk-/, "").slice(0, 8) || "batch";
  return `approved/${folderSegment}/${approvedImageFileName(item, imageIndex)}`;
}

/**
 * Uploads the approved version of one product to Cloudflare R2. Only items in
 * reviewStatus "approved" can be uploaded; rejected and unreviewed images are
 * never uploaded.
 */
export async function uploadApprovedItem(
  job: BulkJobRecord,
  item: BulkItem,
): Promise<{ ok: boolean; error?: string }> {
  const urls = approvedImageUrls(item);
  if (item.reviewStatus !== "approved" || urls.length === 0) {
    return { ok: false, error: "Only approved images can be uploaded." };
  }
  const keys: string[] = [];
  const uploadedUrls: string[] = [];
  try {
    for (let index = 0; index < urls.length; index += 1) {
      const source = await downloadImageSource(urls[index]);
      const key = approvedUploadKey(job, item, index);
      const stored = await putR2Object(key, source.buffer, source.contentType);
      keys.push(stored.key);
      uploadedUrls.push(stored.url);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    item.uploadFlagged = true;
    item.uploadFlagReason = `Upload failed: ${message}`;
    return { ok: false, error: message };
  }
  item.uploadState = "uploaded";
  item.uploadedKey = keys[0];
  item.uploadedKeys = keys;
  item.uploadedUrl = uploadedUrls[0];
  item.uploadedUrls = uploadedUrls;
  item.uploadedAt = new Date().toISOString();
  item.uploadFlagged = false;
  item.uploadFlagReason = undefined;
  return { ok: true };
}

export type UploadApprovedResult = {
  uploaded: number;
  failed: number;
  skipped: number;
};

/** Uploads every approved image that still needs to go to Cloudflare R2. */
export async function uploadApprovedItems(
  job: BulkJobRecord,
  options: { itemIds?: string[] } = {},
): Promise<UploadApprovedResult> {
  const approvedCount = job.items.filter((item) => item.reviewStatus === "approved").length;
  let targets = uploadableApprovedItems(job);
  if (options.itemIds?.length) {
    const wanted = new Set(options.itemIds);
    targets = targets.filter((item) => wanted.has(item.id));
  }
  let uploaded = 0;
  let failed = 0;
  for (const item of targets) {
    const result = await uploadApprovedItem(job, item);
    if (result.ok) uploaded += 1;
    else failed += 1;
  }
  job.updatedAt = new Date().toISOString();
  await saveBulkJob(job);
  return { uploaded, failed, skipped: Math.max(0, approvedCount - targets.length) };
}

/** Explicit removal of a previously uploaded Cloudflare R2 object. */
export async function removeUploadedItem(
  item: BulkItem,
): Promise<{ ok: boolean; error?: string }> {
  const keys = item.uploadedKeys?.length
    ? item.uploadedKeys
    : item.uploadedKey
      ? [item.uploadedKey]
      : [];
  if (keys.length === 0 && !item.uploadedUrl) {
    return { ok: false, error: "This image has not been uploaded to Cloudflare R2." };
  }
  try {
    for (const key of keys) await deleteR2Key(key);
    if (item.uploadedUrl && keys.length === 0) await deleteImageByUrl(item.uploadedUrl);
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "The Cloudflare R2 file could not be removed.",
    };
  }
  item.uploadState = "removed";
  item.uploadFlagged = false;
  item.uploadFlagReason = undefined;
  item.uploadRemovedAt = new Date().toISOString();
  return { ok: true };
}

async function patchCatalogRegistry(
  job: BulkJobRecord,
  item: BulkItem,
  patch: Partial<CatalogProductRecord>,
): Promise<void> {
  if (!item.sourceFolder || !item.sourceProductKey) return;
  try {
    const id = catalogProductId(job.userId, item.sourceFolder, item.sourceProductKey);
    const existing = await getCatalogProduct(id);
    await saveCatalogProduct({
      ...(existing ?? {
        id,
        kind: "catalog-product",
        userId: job.userId,
        folder: item.sourceFolder,
        productKey: item.sourceProductKey,
        label: item.label,
        imageKeys: item.sourceImageKeys ?? [],
        status: "pending",
        updatedAt: new Date().toISOString(),
      }),
      ...patch,
      id,
      updatedAt: new Date().toISOString(),
    });
  } catch {
    // Registry sync is best-effort; the job record stays the source of truth.
  }
}

function clearReviewAndUploadFields(item: BulkItem): void {
  item.versions = [];
  item.activeVersionId = undefined;
  item.generatedImageUrl = undefined;
  item.generationId = undefined;
  item.fidelityCheck = undefined;
  item.reviewStatus = undefined;
  item.rejectionReason = undefined;
  item.rejectionNote = undefined;
  item.rejectedAt = undefined;
  item.approvedVersionId = undefined;
  item.approvedImageUrl = undefined;
  item.approvedImageUrls = undefined;
  item.approvedAt = undefined;
  item.uploadState = undefined;
  item.uploadedUrl = undefined;
  item.uploadedUrls = undefined;
  item.uploadedKey = undefined;
  item.uploadedKeys = undefined;
  item.uploadedAt = undefined;
  item.uploadFlagged = undefined;
  item.uploadFlagReason = undefined;
  item.uploadRemovedAt = undefined;
  item.regenerateRequested = undefined;
  item.regenerateReason = undefined;
  item.regenerateRequestedAt = undefined;
  item.lastRegenerationError = undefined;
}

/**
 * Finalizes a cancelled batch. Future processing stops, completed images are
 * preserved unless the user explicitly asked to delete them, and original
 * source images are never touched.
 */
export async function finalizeCancelledJob(job: BulkJobRecord): Promise<void> {
  const now = new Date().toISOString();
  const deleteCompleted = job.control?.deleteCompletedOnCancel === true;

  for (const item of job.items) {
    if (item.status === "queued" || item.status === "processing") {
      item.status = "skipped";
      item.error = "Batch cancelled.";
      item.stage = undefined;
      item.regenerateRequested = false;
      await patchCatalogRegistry(job, item, { status: "pending", error: "Batch cancelled." });
      continue;
    }

    if (!deleteCompleted) continue;

    const generatedUrls = new Set<string>();
    for (const version of itemVersions(item)) {
      for (const url of version.imageUrls) if (url) generatedUrls.add(url);
    }
    if (item.generatedImageUrl) generatedUrls.add(item.generatedImageUrl);
    if (item.approvedImageUrl) generatedUrls.add(item.approvedImageUrl);
    for (const url of generatedUrls) {
      // Only generated outputs are deleted here; source images are never listed.
      await deleteImageByUrl(url);
    }

    if (item.status === "completed" || item.status === "analyzed" || generatedUrls.size > 0) {
      const hadUploadedCopy = item.uploadState === "uploaded";
      clearReviewAndUploadFields(item);
      if (hadUploadedCopy) {
        // Uploaded Cloudflare copies are not deleted silently; keep them flagged for review.
        item.uploadState = "uploaded";
        item.uploadFlagged = true;
        item.uploadFlagReason =
          "The batch was cancelled and the generated image was deleted locally. The previously uploaded Cloudflare R2 copy is kept and flagged for explicit removal.";
      }
      item.status = "skipped";
      item.error = "Generated image deleted when the batch was cancelled.";
      item.stage = undefined;
      await patchCatalogRegistry(job, item, {
        status: "pending",
        generationId: undefined,
        generatedImageUrl: undefined,
        error: "Generated image deleted when the batch was cancelled.",
      });
    }
  }

  recalculateJobTotals(job);
  job.control = {
    ...(job.control ?? {}),
    cancelRequested: false,
    stopRequested: false,
    cancelledAt: now,
  };
  job.status = "cancelled";
  job.finishedAt = now;
  job.updatedAt = now;
  job.error = undefined;
  job.lease = undefined;
  await saveBulkJob(job);
}
