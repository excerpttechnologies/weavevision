import type {
  BulkGenerationVersion,
  BulkItem,
  BulkJobRecord,
  BulkJobStatus,
} from "./types";

/**
 * Shared review/queue helpers used by the API routes, the worker and the
 * dashboard. This module must stay free of server-only imports so it can be
 * bundled into the client component as well.
 */

export const STOPPED_CONFIRMATION_MESSAGE =
  "Generation has been stopped. Your completed images and remaining queue have been saved. You can review, regenerate or resume whenever you want.";

export const REJECTION_REASONS = [
  { id: "incorrect_fabric_type", label: "Incorrect fabric type" },
  { id: "wrong_colour", label: "Wrong colour" },
  { id: "incorrect_texture", label: "Incorrect texture" },
  { id: "design_or_motif_changed", label: "Design or motif changed" },
  { id: "incorrect_saree_draping", label: "Incorrect saree draping" },
  { id: "poor_image_quality", label: "Poor image quality" },
  { id: "other", label: "Other" },
] as const;

export type RejectionReasonId = (typeof REJECTION_REASONS)[number]["id"];

export const REJECTION_REASON_IDS = REJECTION_REASONS.map((reason) => reason.id) as [
  RejectionReasonId,
  ...RejectionReasonId[],
];

export function rejectionReasonLabel(id: string | undefined | null): string {
  if (!id) return "";
  const found = REJECTION_REASONS.find((reason) => reason.id === id);
  return found?.label ?? id;
}

export function isRejectionReasonId(value: string): value is RejectionReasonId {
  return REJECTION_REASONS.some((reason) => reason.id === value);
}

export function newVersionId(): string {
  const globalCrypto = globalThis.crypto;
  if (globalCrypto && typeof globalCrypto.randomUUID === "function") {
    return `v-${globalCrypto.randomUUID()}`;
  }
  return `v-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function itemVersions(item: BulkItem): BulkGenerationVersion[] {
  if (!Array.isArray(item.versions)) return [];
  return item.versions;
}

export function findVersion(
  item: BulkItem,
  versionId: string | undefined | null,
): BulkGenerationVersion | undefined {
  if (!versionId) return undefined;
  return itemVersions(item).find((version) => version.id === versionId);
}

/** The version currently shown as the product's generated image. */
export function activeVersion(item: BulkItem): BulkGenerationVersion | undefined {
  const versions = itemVersions(item);
  if (item.activeVersionId) {
    const active = versions.find((version) => version.id === item.activeVersionId);
    if (active) return active;
  }
  for (let index = versions.length - 1; index >= 0; index -= 1) {
    if (versions[index].status === "completed") return versions[index];
  }
  return undefined;
}

export function nextVersionNumber(item: BulkItem): number {
  const versions = itemVersions(item);
  return versions.reduce((max, version) => Math.max(max, version.version || 0), 0) + 1;
}

export function generatedImageUrl(item: BulkItem): string | undefined {
  return activeVersion(item)?.imageUrls[0] ?? item.generatedImageUrl;
}

/**
 * Records a freshly generated output as the active version while preserving
 * every earlier version. Previous completed versions are marked superseded but
 * their files stay untouched.
 */
export function recordGeneratedVersion(
  item: BulkItem,
  input: {
    generationId: string;
    imageUrls: string[];
    source: "initial" | "regenerate";
    reason?: string;
    note?: string;
    templateName?: string;
    requestId?: string;
    fidelityCheck?: BulkGenerationVersion["fidelityCheck"];
    quarantined?: boolean;
    quarantineReason?: string;
    createdAt?: string;
    generationRecordId?: string;
  },
): BulkGenerationVersion {
  const versions = [...itemVersions(item)];
  for (const version of versions) {
    if (version.status === "completed") version.status = "superseded";
  }
  const version: BulkGenerationVersion = {
    id: newVersionId(),
    version: versions.reduce((max, entry) => Math.max(max, entry.version || 0), 0) + 1,
    generationId: input.generationRecordId ?? input.generationId,
    imageUrls: input.imageUrls,
    createdAt: input.createdAt ?? new Date().toISOString(),
    status: "completed",
    source: input.source,
    reason: input.reason,
    note: input.note,
    templateName: input.templateName,
    requestId: input.requestId,
    fidelityCheck: input.fidelityCheck,
    quarantined: input.quarantined,
    quarantineReason: input.quarantineReason,
  };
  versions.push(version);
  item.versions = versions;
  item.activeVersionId = version.id;
  item.generationId = version.generationId;
  item.generatedImageUrl = version.imageUrls[0];
  if (version.fidelityCheck) item.fidelityCheck = version.fidelityCheck;
  return version;
}

/** Marks a product approved against one of its generated versions. */
export function approveItemVersion(item: BulkItem, versionId?: string): BulkGenerationVersion {
  const version = findVersion(item, versionId) ?? activeVersion(item);
  if (!version || version.status === "failed" || version.imageUrls.length === 0) {
    throw new Error("This product has no generated image to approve.");
  }
  item.reviewStatus = "approved";
  item.approvedVersionId = version.id;
  item.approvedImageUrl = version.imageUrls[0];
  item.approvedImageUrls = [...version.imageUrls];
  item.approvedAt = new Date().toISOString();
  item.rejectionReason = undefined;
  item.rejectionNote = undefined;
  item.rejectedAt = undefined;
  item.regenerateRequested = false;
  if (item.uploadState === "removed") {
    // The user removed the old Cloudflare file explicitly: allow a fresh upload.
    item.uploadState = "not_uploaded";
    item.uploadedKey = undefined;
    item.uploadedUrl = undefined;
    item.uploadedUrls = undefined;
    item.uploadedKeys = undefined;
  }
  if (item.uploadFlagged && item.uploadState === "uploaded") {
    // The previously uploaded object is still in Cloudflare R2 and is now approved again.
    item.uploadFlagged = false;
    item.uploadFlagReason = undefined;
  }
  return version;
}

/** Marks a product rejected. Uploaded Cloudflare objects are never deleted here. */
export function rejectItem(
  item: BulkItem,
  reason?: string,
  note?: string,
): void {
  item.reviewStatus = "rejected";
  item.rejectionReason = reason;
  item.rejectionNote = note?.trim() ? note.trim() : undefined;
  item.rejectedAt = new Date().toISOString();
  item.approvedVersionId = undefined;
  item.approvedImageUrl = undefined;
  item.approvedImageUrls = undefined;
  item.approvedAt = undefined;
  item.regenerateRequested = false;
  if (item.uploadState === "uploaded") {
    item.uploadFlagged = true;
    item.uploadFlagReason =
      "This image was rejected after it had been uploaded to Cloudflare R2. The file was kept and flagged for review or explicit removal.";
  }
}

/** Queues a replacement generation without touching the current image. */
export function requestItemRegeneration(item: BulkItem, reason?: string): void {
  item.regenerateRequested = true;
  item.regenerateReason = reason;
  if (!item.regenerateRequestedAt) item.regenerateRequestedAt = new Date().toISOString();
  item.lastRegenerationError = undefined;
}

export function isValidVersionForApproval(
  item: BulkItem,
  version?: BulkGenerationVersion,
): { ok: true; version: BulkGenerationVersion } | { ok: false; error: string; code: string } {
  const target = version ?? activeVersion(item);
  if (item.status !== "completed" || !target || target.status === "failed" || target.imageUrls.length === 0) {
    return {
      ok: false,
      error: "This product does not have a completed generated image to approve.",
      code: "no_generated_image",
    };
  }
  if (target.fidelityCheck?.checked === true && target.fidelityCheck.passed === false) {
    const issues = target.fidelityCheck.issues ?? [];
    return {
      ok: false,
      error: `This image failed the fabric/saree fidelity check${issues.length ? `: ${issues.join(" ")}` : "."} Regenerate it before approving.`,
      code: "fidelity_failed",
    };
  }
  return { ok: true, version: target };
}

export function approvedImageUrls(item: BulkItem): string[] {
  if (item.reviewStatus !== "approved") return [];
  const urls = item.approvedImageUrls?.length
    ? item.approvedImageUrls
    : item.approvedImageUrl
      ? [item.approvedImageUrl]
      : [];
  return urls.filter(Boolean);
}

export function isItemUploaded(item: BulkItem): boolean {
  return item.uploadState === "uploaded";
}

/** Items that are approved and still need to be uploaded to Cloudflare R2. */
export function uploadableApprovedItems(job: BulkJobRecord): BulkItem[] {
  return job.items.filter(
    (item) =>
      item.reviewStatus === "approved" &&
      approvedImageUrls(item).length > 0 &&
      item.uploadState !== "uploaded" &&
      item.uploadState !== "removed",
  );
}

export type BulkJobCounters = {
  total: number;
  pending: number;
  processing: number;
  generated: number;
  approved: number;
  rejected: number;
  pendingReview: number;
  regenerationRequired: number;
  failed: number;
  skipped: number;
  needsReview: number;
  paused: number;
  remaining: number;
  completed: number;
};

/**
 * Live counters derived from the persisted item states. Every consumer (API,
 * worker, dashboard) reads the same numbers from the same states.
 */
export function jobCounters(job: BulkJobRecord): BulkJobCounters {
  const counters: BulkJobCounters = {
    total: job.items.length,
    pending: 0,
    processing: 0,
    generated: 0,
    approved: 0,
    rejected: 0,
    pendingReview: 0,
    regenerationRequired: 0,
    failed: 0,
    skipped: 0,
    needsReview: 0,
    paused: 0,
    remaining: 0,
    completed: 0,
  };
  const jobPaused = job.status === "paused" || job.status === "pause_requested";

  for (const item of job.items) {
    if (item.status === "queued") {
      counters.pending += 1;
      if (jobPaused) counters.paused += 1;
    } else if (item.status === "processing") {
      counters.processing += 1;
      if (jobPaused) counters.paused += 1;
    } else if (item.status === "failed") {
      counters.failed += 1;
    } else if (item.status === "skipped") {
      counters.skipped += 1;
    } else if (item.status === "needs_review") {
      counters.needsReview += 1;
    }

    if (item.status === "analyzed") {
      counters.generated += 1;
    }

    if (item.status === "completed") {
      counters.generated += 1;
      counters.completed += 1;
      if (item.reviewStatus === "approved") counters.approved += 1;
      else if (item.reviewStatus === "rejected") counters.rejected += 1;
      else counters.pendingReview += 1;
    }

    if (
      item.status === "completed" &&
      (item.reviewStatus === "rejected" || item.regenerateRequested === true)
    ) {
      counters.regenerationRequired += 1;
    }
  }

  counters.remaining = counters.pending + counters.processing;
  return counters;
}

function sanitizeFileBase(value: string): string {
  const cleaned = value
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned || "product";
}

/**
 * Approved export file name. Existing barcode naming is preserved:
 * FABRICS: 4A1765_1.JPG · SAREES: 5A2081_1.JPG, 5A2081_2.JPG, ...
 */
export function approvedImageFileName(item: BulkItem, imageIndex: number): string {
  const barcode = item.barcode?.trim();
  const base = barcode
    ? sanitizeFileBase(barcode)
    : sanitizeFileBase(item.label || `product-${item.index + 1}`);
  return `${base}_${imageIndex + 1}.JPG`;
}

export function approvedFolderSegment(folder: string): string {
  return sanitizeFileBase(folder);
}

export function isJobRunningStatus(status: BulkJobStatus): boolean {
  return status === "queued" || status === "processing" || status === "resuming";
}

export function isJobControlPendingStatus(status: BulkJobStatus): boolean {
  return status === "pause_requested" || status === "cancelling";
}

export function isJobResumableStatus(status: BulkJobStatus): boolean {
  return status === "paused" || status === "pause_requested";
}

export function isJobFinishedStatus(status: BulkJobStatus): boolean {
  return (
    status === "completed" ||
    status === "completed_with_errors" ||
    status === "failed" ||
    status === "cancelled"
  );
}

/** Recomputes the summary counters stored on the job from its item states. */
export function recalculateJobTotals(job: BulkJobRecord): void {
  let completed = 0;
  let failed = 0;
  let skipped = 0;
  let needsReview = 0;
  for (const item of job.items) {
    if (item.status === "completed" || item.status === "analyzed") completed += 1;
    else if (item.status === "failed") failed += 1;
    else if (item.status === "skipped") skipped += 1;
    else if (item.status === "needs_review") needsReview += 1;
  }
  job.completedItems = completed;
  job.failedItems = failed;
  job.skippedItems = skipped;
  job.needsReviewItems = needsReview;
}

/**
 * Resets products that were mid-flight when a worker died back to the pending
 * queue so they are processed again on recovery (generation is idempotent by
 * requestId, so no duplicate paid output is created).
 */
export function resetInterruptedItems(job: BulkJobRecord): number {
  let reset = 0;
  for (const item of job.items) {
    if (item.status === "processing") {
      item.status = "queued";
      item.stage = undefined;
      item.error = undefined;
      item.regenerateRequested = false;
      reset += 1;
    }
  }
  if (reset > 0) recalculateJobTotals(job);
  return reset;
}

