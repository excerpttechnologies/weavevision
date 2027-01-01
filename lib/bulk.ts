import crypto from "node:crypto";
import type { GenerateInput } from "./generation-core";
import type { BulkItem, BulkJobRecord, BulkJobStatus, ErpPromptContext } from "./types";

/** Idempotency key for one product of a bulk job. */
export function bulkRequestId(jobId: string, itemId: string): string {
  return `bulk:${jobId}:${itemId}`;
}

/** Each regeneration attempt gets its own generation identity so the previous output is preserved. */
export function bulkRegenerationRequestId(
  jobId: string,
  itemId: string,
  attempt: number,
): string {
  return `bulk:${jobId}:${itemId}:regen:${attempt}`;
}

/**
 * Deterministic generation identity for R2 catalog automation. It includes the
 * product, R2 folder, ERP metadata fingerprint and the generation configuration
 * so an unchanged product never triggers duplicate paid generation, while a
 * changed ERP Print Description gets a new identity.
 */
export function catalogRequestId(input: {
  userId: string;
  folder: string;
  productKey: string;
  erpFingerprint?: string;
  configKey: string;
}): string {
  const payload = [
    input.userId,
    input.folder,
    input.productKey,
    input.erpFingerprint ?? "no-erp",
    input.configKey,
  ].join("|");
  const digest = crypto.createHash("sha256").update(payload).digest("hex").slice(0, 32);
  const readable = `catalog:${input.folder}:${input.productKey}`
    .replace(/\s+/g, "-")
    .slice(0, 84);
  return `${readable}:${digest}`;
}

/** Build the single-image generation request for one bulk job product. */
export function bulkItemInput(
  job: Pick<BulkJobRecord, "id" | "input">,
  item: Pick<BulkItem, "id" | "productImages" | "fabricImages">,
  options: { requestId?: string; erpContext?: ErpPromptContext } = {},
): GenerateInput {
  return {
    requestId: options.requestId ?? bulkRequestId(job.id, item.id),
    provider: job.input.provider,
    generationMode: "reference",
    productImages: item.productImages,
    fabricImages: item.fabricImages,
    styleReferenceUrl: job.input.styleReferenceUrl,
    templateId: job.input.templateId,
    category: job.input.category,
    subjectId: job.input.subjectId,
    backgroundId: job.input.backgroundId,
    poseId: job.input.poseId,
    lighting: job.input.lighting,
    quality: job.input.quality,
    aspectRatio: job.input.aspectRatio,
    count: job.input.count,
    customInstructions: job.input.customInstructions,
    attributes: job.input.attributes,
    finalPrompt: "",
    outfitType: job.input.outfitType,
    erpContext: options.erpContext,
    savePromptAsIs: false,
  };
}

export function slugifyFileName(value: string, fallback = "product"): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return slug || fallback;
}

export function bulkJobStatusLabel(status: BulkJobStatus): string {
  switch (status) {
    case "queued":
      return "Queued";
    case "processing":
      return "Running";
    case "pause_requested":
      return "Pause requested";
    case "paused":
      return "Paused";
    case "resuming":
      return "Resuming";
    case "cancelling":
      return "Cancelling";
    case "cancelled":
      return "Cancelled";
    case "completed":
      return "Completed";
    case "completed_with_errors":
      return "Completed with errors";
    case "failed":
      return "Failed";
  }
}

export function isBulkJobActive(status: BulkJobStatus): boolean {
  return (
    status === "queued" ||
    status === "processing" ||
    status === "pause_requested" ||
    status === "resuming" ||
    status === "cancelling"
  );
}
