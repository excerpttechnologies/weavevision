import crypto from "node:crypto";
import {
  CATALOG_PRESENTATION_OPTIONS,
  EXCEL_PRESENTATION_OPTIONS,
  catalogProductProfile,
  excelOutputPrefix,
  selectTemplateForProduct,
} from "./catalog-automation";
import { finalizeCancelledJob } from "./bulk-control";
import { activeVersion, approvedFolderSegment, approvedImageUrls } from "./catalog-review";
import { validateBarcodes } from "./barcode-catalog";
import { dispatchBulkJob } from "./bulk-dispatch";
import { cancelQueuedBulkJob, isQueueConfigured } from "./queue";
import { ASPECT_OPTIONS, BACKGROUNDS, LIGHTING_OPTIONS, POSES, QUALITY_OPTIONS } from "./options";
import { estimateGenerationCost } from "./pricing";
import { buildPrompt, findSubject } from "./prompt-builder";
import { BULK_MAX_ITEMS, type BulkExcelJobCreateInput } from "./schemas";
import {
  catalogProductId,
  getSettings,
  listBulkJobs,
  listCustomModels,
  listGenerations,
  listTemplates,
  saveBulkJob,
  saveCatalogProduct,
} from "./store";
import { summarizeUsage } from "./usage";
import type {
  AiProvider,
  BulkItem,
  BulkJobRecord,
  CatalogProductKind,
  GenerationSettings,
  ModelProfile,
} from "./types";
import type {
  FailedBarcodeRow,
  GenerationReportRow,
} from "./excel-barcode";

/**
 * Excel barcode batch orchestration.
 *
 * Large Excel files are split into bounded child jobs (<= BULK_MAX_ITEMS each)
 * that share one batch id, so the existing BullMQ worker, leases, pause/resume,
 * cancel and crash recovery keep working unchanged.
 */

export type SkippedBarcode = { barcode: string; reason: string };

export type CreateExcelBatchResult =
  | {
      ok: true;
      batchId: string;
      jobs: BulkJobRecord[];
      duplicate: boolean;
      skippedBarcodes: SkippedBarcode[];
      estimatedCostUsd: number;
      unready?: undefined;
    }
  | {
      ok: false;
      status: number;
      error: string;
      code?: string;
      extra?: Record<string, unknown>;
    };

function truncateName(name: string, suffix: string): string {
  const maxBase = Math.max(2, 100 - suffix.length);
  return `${name.trim().slice(0, maxBase)}${suffix}`;
}

function customToProfile(item: {
  id: string;
  name: string;
  group: string;
  description: string;
  prompt: string;
}): ModelProfile {
  return {
    id: item.id,
    name: item.name,
    group: item.group as ModelProfile["group"],
    description: item.description,
    skinTone: "",
    hair: "",
    body: "",
    prompt: item.prompt,
    custom: true,
  };
}

/** Finds existing child jobs for an idempotent batch request. */
export async function findExcelBatchByRequest(
  userId: string,
  requestId: string,
): Promise<BulkJobRecord[]> {
  const jobs = await listBulkJobs(userId);
  return jobs
    .filter((job) => job.automation?.batchRequestId === requestId)
    .sort((a, b) => (a.automation?.batchIndex ?? 0) - (b.automation?.batchIndex ?? 0));
}

/** Lists every child job of one Excel batch in execution order. */
export async function listExcelBatchJobs(
  userId: string,
  batchId: string,
): Promise<BulkJobRecord[]> {
  const jobs = await listBulkJobs(userId);
  return jobs
    .filter((job) => job.automation?.batchId === batchId)
    .sort((a, b) => (a.automation?.batchIndex ?? 0) - (b.automation?.batchIndex ?? 0));
}

export async function createExcelBatchJobs(
  userId: string,
  body: BulkExcelJobCreateInput,
  options: { provider: AiProvider; model: string },
): Promise<CreateExcelBatchResult> {
  // Idempotency: the same requestId never creates a second paid batch.
  const existing = await findExcelBatchByRequest(userId, body.requestId);
  if (existing.length > 0) {
    const batchId = existing[0].automation?.batchId ?? "";
    return {
      ok: true,
      batchId,
      jobs: existing,
      duplicate: true,
      skippedBarcodes: [],
      estimatedCostUsd: existing.reduce((sum, job) => sum + (job.estimatedCostUsd ?? 0), 0),
    };
  }

  if (body.processingMode === "analyze_generate" && !body.confirmPaidGeneration) {
    return {
      ok: false,
      status: 400,
      error:
        "Paid AI image generation must be explicitly confirmed before the batch can start.",
      code: "confirmation_required",
    };
  }
  if (body.processingMode === "analyze_generate" && body.maxBudgetUsd <= 0) {
    return {
      ok: false,
      status: 400,
      error:
        "Set a maximum generation budget greater than 0 to run Analyze & Generate. Use Analyze Only to skip paid generation.",
      code: "budget_required",
    };
  }

  const settings = await getSettings(userId);
  const templates = await listTemplates(false);
  if (!templates.some((template) => template.enabled)) {
    return {
      ok: false,
      status: 400,
      error: "No enabled prompt template is available. Enable or create one in Prompt Templates first.",
    };
  }

  const customProfiles = (await listCustomModels()).map(customToProfile);

  // Validate the selected barcodes live against R2 and the read-only ERP.
  let validation;
  try {
    validation = await validateBarcodes(
      userId,
      body.barcodes.map((barcode, index) => ({ barcode, rowNumber: index + 2 })),
      { allowMissingErpFallback: body.allowMissingErpFallback },
    );
  } catch (error) {
    return {
      ok: false,
      status: 500,
      error:
        error instanceof Error
          ? error.message
          : "The selected barcodes could not be validated.",
    };
  }

  const inProgress = validation.rows.filter((row) => row.existingStatus === "in_progress");
  const unready = validation.rows.filter((row) => !row.ready || row.existingStatus === "in_progress");
  if (unready.length > 0) {
    return {
      ok: false,
      status: 422,
      error:
        inProgress.length === validation.rows.length
          ? "The selected barcodes are already being processed in another active batch."
          : `${unready.length} selected barcode${unready.length === 1 ? "" : "s"} failed validation. Resolve the issues in the preview before starting generation.`,
      code: "barcodes_not_ready",
      extra: {
        unready: unready.map((row) => ({
          barcode: row.barcode,
          issues: row.existingStatus === "in_progress"
            ? [`Barcode ${row.barcode} is already being processed in an active batch.`]
            : row.issues,
        })),
      },
    };
  }

  // Skip previously generated products only when the user asked for it.
  const skippedBarcodes: SkippedBarcode[] = [];
  const activeRows = validation.rows.filter((row) => {
    if (!body.skipGenerated) return true;
    const generated = row.existingStatus === "generated" || row.previouslyGenerated;
    const analyzed = row.existingStatus === "analyzed" && body.processingMode === "analyze_only";
    if (generated || analyzed) {
      skippedBarcodes.push({
        barcode: row.barcode,
        reason: generated
          ? "Already generated previously and Skip Previously Generated Images is enabled."
          : "Already analyzed and Analyze Only is selected.",
      });
      return false;
    }
    return true;
  });

  if (activeRows.length === 0) {
    return {
      ok: false,
      status: 409,
      error:
        skippedBarcodes.length > 0
          ? "Every selected barcode was already processed. Disable Skip Previously Generated Images to generate them again."
          : "No selected barcodes are ready for generation.",
      code: "no_barcodes",
      extra: { skippedBarcodes },
    };
  }

  const presentation = body.presentation;
  const defaultKind: CatalogProductKind =
    presentation === "fabric-photography" ? "fabric" : "saree";

  let defaultTemplate = selectTemplateForProduct(templates, defaultKind);
  if (presentation === "custom-template") {
    if (!body.templateId) {
      return {
        ok: false,
        status: 400,
        error: "Choose a template from the template library for Custom Template mode.",
        code: "template_required",
      };
    }
    const chosen = templates.find(
      (template) => template.id === body.templateId && template.enabled,
    );
    if (!chosen) {
      return {
        ok: false,
        status: 400,
        error: "The selected custom template is missing or disabled.",
        code: "template_not_found",
      };
    }
    defaultTemplate = chosen;
  }
  if (!defaultTemplate) {
    return {
      ok: false,
      status: 400,
      error: "No enabled prompt template is available.",
    };
  }

  const defaultProfile = catalogProductProfile(defaultKind, {});

  let subjectId = defaultProfile.subjectId;
  if (body.subjectId) {
    const candidate = findSubject(body.subjectId, customProfiles);
    if (!candidate) {
      return {
        ok: false,
        status: 400,
        error: "Choose a valid model or mannequin.",
        code: "invalid_subject",
      };
    }
    subjectId = candidate.id;
  }
  const subject = findSubject(subjectId, customProfiles);

  let backgroundId = defaultProfile.backgroundId;
  if (body.backgroundId) {
    const candidate = BACKGROUNDS.find((entry) => entry.id === body.backgroundId);
    if (!candidate) {
      return {
        ok: false,
        status: 400,
        error: "Choose a valid background.",
        code: "invalid_background",
      };
    }
    backgroundId = candidate.id;
  }
  const background =
    BACKGROUNDS.find((entry) => entry.id === backgroundId) ?? BACKGROUNDS[0];
  const pose = POSES.find((entry) => entry.id === defaultProfile.poseId) ?? POSES[0];
  const lighting =
    LIGHTING_OPTIONS.find((entry) => entry.id === defaultProfile.lighting) ?? LIGHTING_OPTIONS[0];
  const aspect =
    ASPECT_OPTIONS.find((entry) => entry.id === body.aspectRatio) ?? ASPECT_OPTIONS[0];
  const qualityOption =
    QUALITY_OPTIONS.find((entry) => entry.id === body.quality) ?? QUALITY_OPTIONS[1];
  const imagesPerBarcode = Math.max(1, Math.min(4, body.imagesPerBarcode ?? 1));

  const generationSettings: GenerationSettings = {
    generationMode: "reference",
    provider: options.provider,
    category: defaultProfile.category,
    templateId: defaultTemplate.id,
    templateName: defaultTemplate.name,
    subjectId,
    subjectName: subject?.name,
    backgroundId: background.id,
    backgroundName: background.name,
    poseId: pose.id,
    poseName: pose.name,
    lighting: lighting.id,
    quality: qualityOption.id,
    qualityLabel: qualityOption.label,
    aspectRatio: aspect.id,
    size: aspect.size,
    count: imagesPerBarcode,
  };

  // Estimated cost per barcode (same pricing inputs the worker will use).
  const previewPrompt = buildPrompt({
    template: defaultTemplate,
    settings: generationSettings,
    attributes: {},
    customInstructions: "",
    styleReferenceSupplied: false,
    subjectReferenceSupplied: Boolean(subject?.referenceImage),
    productImageCount: 1,
    outfitType: "",
    subject,
  });
  const estimateForImages = (imageCount: number): number => {
    if (body.processingMode !== "analyze_generate") return 0;
    const inputImageCount = Math.min(4, Math.max(1, imageCount)) + (subject?.referenceImage ? 1 : 0);
    return estimateGenerationCost({
      model: options.model,
      quality: qualityOption.id,
      size: aspect.size,
      promptChars: previewPrompt.length,
      inputImageCount,
      outputCount: imagesPerBarcode,
      usdToInr: settings.usdToInr,
    }).breakdown.totalUsd;
  };
  const totalEstimatedCostUsd = activeRows.reduce(
    (sum, row) => sum + estimateForImages(row.imageCount),
    0,
  );

  if (body.processingMode === "analyze_generate" && totalEstimatedCostUsd > 0) {
    const usageSummary = summarizeUsage(await listGenerations(userId), settings);
    if (
      settings.dailyLimitUsd > 0 &&
      usageSummary.today.costUsd + totalEstimatedCostUsd > settings.dailyLimitUsd
    ) {
      return {
        ok: false,
        status: 429,
        error: `The daily spending limit of $${settings.dailyLimitUsd.toFixed(2)} would be exceeded by this batch. Raise the limit in Settings or reduce the selected barcodes.`,
        code: "daily_limit",
      };
    }
    if (
      settings.monthlyLimitUsd > 0 &&
      usageSummary.month.costUsd + totalEstimatedCostUsd > settings.monthlyLimitUsd
    ) {
      return {
        ok: false,
        status: 429,
        error: `The monthly spending limit of $${settings.monthlyLimitUsd.toFixed(2)} would be exceeded by this batch. Raise the limit in Settings or reduce the selected barcodes.`,
        code: "monthly_limit",
      };
    }
  }

  // Split into bounded child jobs compatible with the 25-product bulk limit.
  const chunks: typeof activeRows[] = [];
  for (let offset = 0; offset < activeRows.length; offset += BULK_MAX_ITEMS) {
    chunks.push(activeRows.slice(offset, offset + BULK_MAX_ITEMS));
  }

  const batchId = `excel-batch-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const batchCount = chunks.length;
  const jobs: BulkJobRecord[] = [];
  const enqueueErrors: { job: BulkJobRecord; message: string }[] = [];

  chunks.forEach((chunk, chunkIndex) => {
    const items: BulkItem[] = chunk.map((row, itemIndex) => {
      const folder = row.folder as string;
      const outputPrefix = excelOutputPrefix(folder, row.barcode);
      return {
        id: crypto.randomUUID(),
        index: itemIndex,
        label: (row.printDescription || row.barcode).slice(0, 120),
        productImages: row.images.slice(0, 4).map((image) => image.url),
        fabricImages: [],
        status: "queued",
        createdAt: now,
        sourceFolder: folder,
        sourceProductKey: row.barcode,
        sourceImageKeys: row.images.map((image) => image.key),
        barcode: row.barcode,
        erpMatchStatus: row.erpStatus,
        erpMatchCode: row.erpMatchCode,
        erp: row.erp,
        erpFingerprint: row.erpFingerprint,
        erpSyncedAt: row.erp?.fetchedAt ?? now,
        reviewRequired: false,
        outputPrefix,
        costUsd: 0,
      };
    });

    const folderProducts: Record<string, number> = {};
    for (const item of items) {
      if (!item.sourceFolder) continue;
      folderProducts[item.sourceFolder] = (folderProducts[item.sourceFolder] ?? 0) + 1;
    }
    const folders = Object.keys(folderProducts).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const chunkEstimate = chunk.reduce((sum, row) => sum + estimateForImages(row.imageCount), 0);
    const suffix = batchCount > 1 ? ` (${chunkIndex + 1}/${batchCount})` : "";

    const job: BulkJobRecord = {
      id: `bulk-${crypto.randomUUID()}`,
      kind: "bulk-job",
      userId,
      requestId: chunkIndex === 0 ? body.requestId : `${body.requestId}-b${chunkIndex + 1}`,
      name: truncateName(body.name, suffix),
      status: "queued",
      uploadMode: "manual",
      control: {},
      templateId: defaultTemplate.id,
      templateName:
        presentation === "auto"
          ? "Auto-selected per product"
          : defaultTemplate.name,
      settings: generationSettings,
      input: {
        provider: options.provider,
        templateId: defaultTemplate.id,
        category: defaultProfile.category,
        subjectId,
        backgroundId: background.id,
        poseId: pose.id,
        lighting: lighting.id,
        quality: qualityOption.id,
        aspectRatio: aspect.id,
        count: imagesPerBarcode,
        customInstructions: "",
        attributes: {},
        outfitType: "",
        styleReferenceUrl: "",
      },
      model: options.model,
      items,
      totalItems: items.length,
      completedItems: 0,
      failedItems: 0,
      skippedItems: 0,
      needsReviewItems: 0,
      usage: {},
      estimatedCostUsd: chunkEstimate,
      costUsd: 0,
      costInr: 0,
      usdToInr: settings.usdToInr,
      automation: {
        source: "excel",
        folders,
        presentation,
        productLimit: items.length,
        processingMode: body.processingMode,
        skipGenerated: body.skipGenerated,
        maxBudgetUsd: body.maxBudgetUsd,
        totalSourceImages: chunk.reduce((sum, row) => sum + row.imageCount, 0),
        folderProducts,
        allowMissingErpFallback: body.allowMissingErpFallback,
        templateId: presentation === "custom-template" ? defaultTemplate.id : undefined,
        subjectId: body.subjectId ? subjectId : undefined,
        backgroundId: body.backgroundId ? background.id : undefined,
        imagesPerBarcode,
        excelImport: {
          fileName: body.excelImport.fileName,
          sheetName: body.excelImport.sheetName,
          columnLabel: body.excelImport.columnLabel,
          totalExcelRows: body.excelImport.totalExcelRows ?? 0,
          uniqueBarcodes: body.excelImport.uniqueBarcodes ?? 0,
          duplicateRowCount: body.excelImport.duplicateRowCount ?? 0,
        },
        batchId,
        batchIndex: chunkIndex,
        batchCount,
        batchRequestId: body.requestId,
        batchName: body.name.trim().slice(0, 100),
      },
      createdAt: now,
      updatedAt: now,
    };
    jobs.push(job);
  });

  // Persist all jobs before enqueueing so a queue failure never loses the batch.
  for (const job of jobs) await saveBulkJob(job);

  for (const job of jobs) {
    for (const item of job.items) {
      if (!item.sourceFolder || !item.sourceProductKey) continue;
      await saveCatalogProduct({
        id: catalogProductId(userId, item.sourceFolder, item.sourceProductKey),
        kind: "catalog-product",
        userId,
        folder: item.sourceFolder,
        productKey: item.sourceProductKey,
        label: item.label,
        imageKeys: item.sourceImageKeys ?? [],
        status: "pending",
        jobId: job.id,
        outputPrefix: item.outputPrefix,
        barcode: item.barcode,
        erpMatchStatus: item.erpMatchStatus,
        erpMatchCode: item.erpMatchCode,
        erp: item.erp,
        erpFingerprint: item.erpFingerprint,
        erpSyncedAt: item.erpSyncedAt,
        updatedAt: now,
      });
    }
  }

  for (const job of jobs) {
    try {
      await dispatchBulkJob(job.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      enqueueErrors.push({ job, message });
      const finishedAt = new Date().toISOString();
      const failed: BulkJobRecord = {
        ...job,
        status: "failed",
        error:
          "The Redis queue could not be reached. Check that Redis is running and that REDIS_URL is correct, then start the batch again.",
        finishedAt,
        updatedAt: finishedAt,
      };
      await saveBulkJob(failed);
      for (const item of job.items) {
        if (!item.sourceFolder || !item.sourceProductKey) continue;
        await saveCatalogProduct({
          id: catalogProductId(userId, item.sourceFolder, item.sourceProductKey),
          kind: "catalog-product",
          userId,
          folder: item.sourceFolder,
          productKey: item.sourceProductKey,
          label: item.label,
          imageKeys: item.sourceImageKeys ?? [],
          status: "failed",
          jobId: job.id,
          outputPrefix: item.outputPrefix,
          barcode: item.barcode,
          erpMatchStatus: item.erpMatchStatus,
          erpMatchCode: item.erpMatchCode,
          erp: item.erp,
          erpFingerprint: item.erpFingerprint,
          erpSyncedAt: item.erpSyncedAt,
          error: failed.error,
          updatedAt: finishedAt,
        });
      }
    }
  }

  if (enqueueErrors.length === jobs.length) {
    return {
      ok: false,
      status: 503,
      error:
        "The Redis queue could not be reached. Check that Redis is running and that REDIS_URL is correct, then start the batch again.",
      code: "queue_unreachable",
      extra: { batchId, jobs: jobs.map((job) => job.id) },
    };
  }

  return {
    ok: true,
    batchId,
    jobs,
    duplicate: false,
    skippedBarcodes,
    estimatedCostUsd: totalEstimatedCostUsd,
  };
}

export type ExcelBatchSummary = {
  batchId: string;
  name: string;
  status: BulkJobRecord["status"];
  jobCount: number;
  totalItems: number;
  queuedItems: number;
  processingItems: number;
  completedItems: number;
  analyzedItems: number;
  failedItems: number;
  skippedItems: number;
  needsReviewItems: number;
  approvedItems: number;
  rejectedItems: number;
  costUsd: number;
  costInr: number;
  estimatedCostUsd: number;
  maxBudgetUsd: number;
  createdAt: string;
  updatedAt: string;
  fileName?: string;
  presentation?: string;
  processingMode?: string;
  imagesPerBarcode?: number;
  error?: string;
};

function aggregateBatchStatus(jobs: BulkJobRecord[]): BulkJobRecord["status"] {
  const statuses = jobs.map((job) => job.status);
  if (statuses.length === 0) return "queued";
  if (statuses.some((status) => status === "cancelling")) return "cancelling";
  if (statuses.some((status) => status === "processing" || status === "resuming")) {
    return "processing";
  }
  if (statuses.some((status) => status === "pause_requested")) return "pause_requested";
  if (statuses.some((status) => status === "paused")) return "paused";
  if (statuses.some((status) => status === "queued")) return "queued";
  if (statuses.every((status) => status === "cancelled")) return "cancelled";
  if (statuses.every((status) => status === "failed")) return "failed";
  if (statuses.some((status) => status === "failed" || status === "completed_with_errors")) {
    return "completed_with_errors";
  }
  return "completed";
}

export function summarizeExcelBatch(jobs: BulkJobRecord[]): ExcelBatchSummary {
  const first = jobs[0];
  const items = jobs.flatMap((job) => job.items);
  const count = (predicate: (item: BulkItem) => boolean) => items.filter(predicate).length;
  const createdAt = jobs.reduce(
    (min, job) => (job.createdAt < min ? job.createdAt : min),
    first?.createdAt ?? new Date().toISOString(),
  );
  const updatedAt = jobs.reduce(
    (max, job) => (job.updatedAt > max ? job.updatedAt : max),
    first?.updatedAt ?? createdAt,
  );
  const automation = first?.automation;
  return {
    batchId: automation?.batchId ?? "",
    name: automation?.batchName ?? first?.name ?? "Excel barcode batch",
    status: aggregateBatchStatus(jobs),
    jobCount: jobs.length,
    totalItems: jobs.reduce((sum, job) => sum + job.items.length, 0),
    queuedItems: count((item) => item.status === "queued"),
    processingItems: count((item) => item.status === "processing"),
    completedItems: count((item) => item.status === "completed"),
    analyzedItems: count((item) => item.status === "analyzed"),
    failedItems: count((item) => item.status === "failed"),
    skippedItems: count((item) => item.status === "skipped"),
    needsReviewItems: count((item) => item.status === "needs_review"),
    approvedItems: count((item) => item.reviewStatus === "approved"),
    rejectedItems: count((item) => item.reviewStatus === "rejected"),
    costUsd: jobs.reduce((sum, job) => sum + (job.costUsd ?? 0), 0),
    costInr: jobs.reduce((sum, job) => sum + (job.costInr ?? 0), 0),
    estimatedCostUsd: jobs.reduce((sum, job) => sum + (job.estimatedCostUsd ?? 0), 0),
    maxBudgetUsd: automation?.maxBudgetUsd ?? 0,
    createdAt,
    updatedAt,
    fileName: automation?.excelImport?.fileName,
    presentation: automation?.presentation,
    processingMode: automation?.processingMode,
    imagesPerBarcode: automation?.imagesPerBarcode,
    error: jobs.find((job) => job.error)?.error,
  };
}

export type BatchItemEntry = { job: BulkJobRecord; item: BulkItem };

export function batchItemEntries(jobs: BulkJobRecord[]): BatchItemEntry[] {
  return jobs.flatMap((job) => job.items.map((item) => ({ job, item })));
}

const ITEM_STATUS_LABELS: Record<BulkItem["status"], string> = {
  queued: "Queued",
  processing: "Processing",
  analyzed: "Analyzed",
  completed: "Completed",
  failed: "Failed",
  skipped: "Skipped",
  needs_review: "Needs Review",
};

export function batchItemStatusLabel(item: BulkItem): string {
  return ITEM_STATUS_LABELS[item.status] ?? item.status;
}

function itemQualityScore(item: BulkItem): string {
  const version = activeVersion(item);
  const check = version?.fidelityCheck ?? item.fidelityCheck;
  if (!check) return "";
  if (typeof check.score === "number") return `${Math.round(check.score * 100)}%`;
  if (!check.checked) return "";
  return check.passed ? "Passed" : "Failed";
}

function formatCostUsd(value: number | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "";
  return `$${value.toFixed(4)}`;
}

export function buildBatchReportRows(jobs: BulkJobRecord[]): GenerationReportRow[] {
  return batchItemEntries(jobs).map(({ job, item }) => {
    const version = activeVersion(item);
    const generatedUrl = version?.imageUrls[0] ?? item.generatedImageUrl ?? "";
    const originalUrl = item.productImages[0] ?? "";
    const error = item.error ?? item.lastRegenerationError ?? item.reviewReason ?? "";
    return {
      barcode: item.barcode ?? item.sourceProductKey ?? "",
      printDescription: item.erp?.printDescription ?? item.manualDescription ?? "",
      originalImageUrl: originalUrl,
      generatedImageUrl: generatedUrl,
      status: batchItemStatusLabel(item),
      qualityScore: itemQualityScore(item),
      cost: formatCostUsd(item.costUsd ?? job.costUsd / Math.max(1, job.items.length)),
      error,
    };
  });
}

export function buildBatchFailedRows(jobs: BulkJobRecord[]): FailedBarcodeRow[] {
  return batchItemEntries(jobs)
    .filter(
      ({ item }) =>
        item.status === "failed" ||
        item.status === "needs_review" ||
        item.status === "skipped" ||
        (item.status !== "completed" && item.status !== "analyzed") ||
        Boolean(item.error),
    )
    .map(({ item }) => ({
      barcode: item.barcode ?? item.sourceProductKey ?? "",
      printDescription: item.erp?.printDescription ?? item.manualDescription ?? "",
      status: batchItemStatusLabel(item),
      error: item.error ?? item.reviewReason ?? item.lastRegenerationError ?? "",
      r2Status:
        (item.sourceImageKeys?.length ?? 0) > 0
          ? `${item.sourceImageKeys?.length ?? 0} image(s) found`
          : "Images not found",
      erpStatus: item.erpMatchStatus ?? "not_found",
    }));
}

export type BatchZipScope = "all" | "selected" | "approved";

export type BatchZipFile = { name: string; url: string };

function imageExtension(url: string): string {
  const clean = url.split("?")[0].toLowerCase();
  if (clean.endsWith(".webp")) return "WEBP";
  if (clean.endsWith(".png")) return "PNG";
  return "JPG";
}

function sanitizeBarcodeBase(value: string): string {
  const cleaned = value
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned || "product";
}

/** Short manifest label for items without an exportable generated image. */
function rejectedOrPendingLabel(item: BulkItem): string {
  if (item.reviewStatus === "rejected") return "REJECTED";
  if (item.status === "completed") return "PENDING REVIEW";
  return item.status.toUpperCase();
}

/**
 * Collects generated image files for the requested export scope. File names
 * keep the barcode relationship: catalog/<folder>/<barcode>_<n>.<EXT>.
 */
export function collectBatchZipFiles(
  jobs: BulkJobRecord[],
  scope: BatchZipScope,
  selectedItemIds: string[] = [],
): { files: BatchZipFile[]; manifest: string[] } {
  const files: BatchZipFile[] = [];
  const manifest: string[] = [
    "AI-generated catalog images. A human must review every image before publishing.",
    `Export scope: ${scope}`,
    "",
  ];
  const selected = new Set(selectedItemIds);
  const entries = batchItemEntries(jobs);

  for (const { item } of entries) {
    const barcode = item.barcode?.trim() || item.sourceProductKey || `product-${item.index + 1}`;
    const folder = item.sourceFolder ? `${approvedFolderSegment(item.sourceFolder)}/` : "";
    let urls: string[] = [];
    if (scope === "approved") {
      if (item.reviewStatus !== "approved") continue;
      urls = approvedImageUrls(item);
    } else {
      if (scope === "selected" && selected.size > 0 && !selected.has(item.id)) continue;
      const version = activeVersion(item);
      urls = version?.imageUrls?.length
        ? version.imageUrls
        : item.generatedImageUrl
          ? [item.generatedImageUrl]
          : [];
      if (scope === "all" && item.status !== "completed" && urls.length === 0) continue;
    }
    if (urls.length === 0) {
      manifest.push(`${folder}${barcode}: ${rejectedOrPendingLabel(item)} (excluded)`);
      continue;
    }
    manifest.push(`${folder}${barcode}: ${batchItemStatusLabel(item)} · ${urls.length} image(s)`);
    const base = sanitizeBarcodeBase(barcode);
    urls.forEach((url, index) => {
      files.push({
        name: `${folder}${base}_${index + 1}.${imageExtension(url)}`,
        url,
      });
    });
  }

  return { files, manifest };
}

function leaseActive(job: BulkJobRecord): boolean {
  if (!job.lease) return false;
  const expires = Date.parse(job.lease.expiresAt);
  return Number.isFinite(expires) && expires > Date.now();
}

const FINISHED_STATUSES = new Set(["completed", "completed_with_errors", "failed", "cancelled"]);

export type BatchControlPayload = {
  action: "stop" | "resume" | "cancel" | "upload_mode";
  mode?: "after_current" | "immediate";
  confirm?: boolean;
  deleteCompleted?: boolean;
  uploadMode?: "auto" | "manual";
};

export type BatchControlResult =
  | { ok: true; jobs: BulkJobRecord[]; message: string; note?: string }
  | { ok: false; status: number; error: string; code?: string };

/**
 * Applies STOP / RESUME / CANCEL / upload-mode to every child job of an Excel
 * batch. Mirrors the single-job control route semantics.
 */
export async function applyExcelBatchControl(
  userId: string,
  batchId: string,
  payload: BatchControlPayload,
): Promise<BatchControlResult> {
  const jobs = await listExcelBatchJobs(userId, batchId);
  if (jobs.length === 0) {
    return { ok: false, status: 404, error: "Excel batch not found." };
  }
  const now = new Date().toISOString();

  if (payload.action === "stop") {
    const mode = payload.mode ?? "after_current";
    let changed = 0;
    for (const job of jobs) {
      if (FINISHED_STATUSES.has(job.status) || job.status === "paused" || job.status === "cancelling") {
        continue;
      }
      job.control = {
        ...(job.control ?? {}),
        stopMode: mode,
        stopRequested: true,
        stopRequestedAt: job.control?.stopRequestedAt ?? now,
      };
      job.status = "pause_requested";
      job.error = undefined;
      job.updatedAt = now;
      await saveBulkJob(job);
      changed += 1;
    }
    if (changed === 0) {
      const allPaused = jobs.every((job) => job.status === "paused");
      if (allPaused) {
        return {
          ok: true,
          jobs,
          message:
            "Generation has been stopped. Your completed images and remaining queue have been saved.",
        };
      }
      return { ok: false, status: 409, error: "This batch is not running.", code: "not_running" };
    }
    return {
      ok: true,
      jobs,
      message:
        "Generation has been stopped. Your completed images and remaining queue have been saved. You can review, regenerate or resume whenever you want.",
      note:
        mode === "immediate"
          ? "Immediate pause: no new generation requests will be scheduled. A request that is already running cannot be cancelled by the provider and will be saved safely for review."
          : "Stop after current image: the product being generated will finish and be saved, then the batch pauses before the next product.",
    };
  }

  if (payload.action === "resume") {
    if (!isQueueConfigured()) {
      return {
        ok: false,
        status: 503,
        error:
          "Bulk catalog needs a Redis queue. Set REDIS_URL and start the worker with npm run worker.",
        code: "queue_not_configured",
      };
    }
    const resumable = jobs.filter(
      (job) => job.status === "paused" || job.status === "pause_requested",
    );
    if (resumable.length === 0) {
      return { ok: false, status: 409, error: "Only a paused batch can be resumed.", code: "not_paused" };
    }
    let resumed = 0;
    let lastError: string | null = null;
    for (const job of resumable) {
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
        resumed += 1;
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
        job.status = previous.status;
        job.control = previous.control;
        job.updatedAt = new Date().toISOString();
        await saveBulkJob(job);
      }
    }
    if (resumed === 0) {
      return {
        ok: false,
        status: 503,
        error:
          lastError
            ? "The Redis queue could not be reached. The batch is still paused; try resuming again."
            : "The batch could not be resumed.",
        code: "queue_unreachable",
      };
    }
    return {
      ok: true,
      jobs,
      message: "Generation has been resumed. Completed products are not regenerated.",
    };
  }

  if (payload.action === "cancel") {
    if (!payload.confirm) {
      return {
        ok: false,
        status: 400,
        error: "Cancelling the batch must be confirmed.",
        code: "confirm_required",
      };
    }
    let cancelledOrPending = 0;
    for (const job of jobs) {
      if (job.status === "cancelled") continue;
      if (FINISHED_STATUSES.has(job.status)) continue;
      const previousStatus = job.status;
      const workerOwnsJob =
        (previousStatus === "processing" ||
          previousStatus === "resuming" ||
          previousStatus === "pause_requested") &&
        leaseActive(job);
      job.control = {
        ...(job.control ?? {}),
        cancelRequested: true,
        cancelRequestedAt: now,
        deleteCompletedOnCancel: payload.deleteCompleted === true,
        stopRequested: false,
      };
      job.status = "cancelling";
      job.updatedAt = now;
      await saveBulkJob(job);
      cancelledOrPending += 1;
      if (!workerOwnsJob) {
        await cancelQueuedBulkJob(job.id);
        await finalizeCancelledJob(job);
      }
    }
    if (cancelledOrPending === 0) {
      return {
        ok: false,
        status: 409,
        error: "This batch has already finished and cannot be cancelled.",
        code: "already_finished",
      };
    }
    return {
      ok: true,
      jobs,
      message:
        payload.deleteCompleted === true
          ? "The batch has been cancelled and the generated images were deleted. Original uploaded images are untouched."
          : "The batch has been cancelled. Already completed images were preserved.",
    };
  }

  if (payload.action === "upload_mode") {
    if (!payload.uploadMode) {
      return { ok: false, status: 400, error: "Choose an upload mode: auto or manual." };
    }
    for (const job of jobs) {
      job.uploadMode = payload.uploadMode;
      job.updatedAt = now;
      await saveBulkJob(job);
    }
    return {
      ok: true,
      jobs,
      message:
        payload.uploadMode === "auto"
          ? "Approved images are uploaded to Cloudflare R2 automatically."
          : "Approved images will only be uploaded when you start the upload manually.",
    };
  }

  return { ok: false, status: 400, error: "Unknown action." };
}

/** Labels used by the reports/export manifest. */
export const EXCEL_PRESENTATION_LABELS: Record<string, string> = Object.fromEntries([
  ...CATALOG_PRESENTATION_OPTIONS.map((option) => [option.id, option.label]),
  ...EXCEL_PRESENTATION_OPTIONS.map((option) => [option.id, option.label]),
]);
