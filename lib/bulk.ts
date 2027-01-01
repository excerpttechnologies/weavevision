import type { GenerateInput } from "./generation-core";
import type { BulkItem, BulkJobRecord, BulkJobStatus } from "./types";

/** Idempotency key for one product of a bulk job. */
export function bulkRequestId(jobId: string, itemId: string): string {
  return `bulk:${jobId}:${itemId}`;
}

/** Build the single-image generation request for one bulk job product. */
export function bulkItemInput(
  job: Pick<BulkJobRecord, "id" | "input">,
  item: Pick<BulkItem, "id" | "productImages" | "fabricImages">,
): GenerateInput {
  return {
    requestId: bulkRequestId(job.id, item.id),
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
      return "Processing";
    case "completed":
      return "Completed";
    case "completed_with_errors":
      return "Completed with errors";
    case "failed":
      return "Failed";
  }
}

export function isBulkJobActive(status: BulkJobStatus): boolean {
  return status === "queued" || status === "processing";
}
