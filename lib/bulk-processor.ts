import { Worker, type Job } from "bullmq";
import { bulkItemInput, bulkRegenerationRequestId, catalogRequestId } from "./bulk";
import {
  acquireJobLease,
  finalizeCancelledJob,
  releaseJobLease,
  renewJobLease,
  WORKER_INSTANCE_ID,
} from "./bulk-control";
import { checkProductFidelity } from "./catalog-fidelity";
import {
  CATALOG_R2_PREFIX,
  ERP_MATCH_CODES,
  automationOutputPrefix,
  catalogProductProfile,
  detectErpImageConflict,
  detectProductKind,
  excelOutputPrefix,
  extractProductBarcode,
  isBarcodeImageKey,
  offlineErpGate,
  presentationHint,
  selectTemplateForProduct,
} from "./catalog-automation";
import {
  activeVersion,
  itemVersions,
  recalculateJobTotals,
  recordGeneratedVersion,
  resetInterruptedItems,
} from "./catalog-review";
import {
  ErpUnavailableError,
  buildErpPromptContext,
  erpCatalogStatus,
  lookupErpProducts,
  normalizeErpBarcode,
  type ErpResolution,
} from "./erp";
import { analyzeProductWithGemini, describeGeminiError, geminiVisionModel } from "./gemini";
import { executeGeneration, type GenerateInput } from "./generation-core";
import {
  ASPECT_OPTIONS,
  BACKGROUNDS,
  LIGHTING_OPTIONS,
  POSES,
  QUALITY_OPTIONS,
} from "./options";
import {
  analyzeProduct,
  describeOpenAIError,
  redactError,
  visionModel,
} from "./openai";
import { calculateVisionCost, estimateGenerationCost } from "./pricing";
import { buildPrompt, findSubject } from "./prompt-builder";
import {
  BULK_QUEUE_NAME,
  enqueueBulkJob,
  enqueueRegenerationJob,
  isQueueConfigured,
  redisConnectionOptions,
  type BulkQueueJobData,
} from "./queue";
import { startWorkerHeartbeat } from "./worker-health";
import { downloadImageSource, downloadR2Key } from "./storage";
import {
  catalogProductId,
  getBulkJobById,
  getCatalogProduct,
  getTemplate,
  listAllBulkJobs,
  listCustomModels,
  listTemplates,
  saveBulkJob,
  saveCatalogProduct,
} from "./store";
import type {
  BulkItem,
  BulkJobRecord,
  BulkStopMode,
  CatalogProductKind,
  CatalogProductStatus,
  GenerationSettings,
  ModelProfile,
  ProductAttributes,
  TokenUsage,
} from "./types";

const FATAL_CODES = new Set(["daily_limit", "monthly_limit", "missing_api_key", "erp_unavailable"]);
const HEARTBEAT_INTERVAL_MS = 30_000;
const RUNNING_STATUSES = new Set(["queued", "processing", "resuming", "pause_requested", "cancelling"]);

export type BulkProcessorDeps = {
  executeGeneration?: typeof executeGeneration;
  checkFidelity?: typeof checkProductFidelity;
};

type ControlDecision = "continue" | "pause" | "cancel";

function log(message: string): void {
  console.log(`[woven-worker] ${new Date().toISOString()} ${message}`);
}

function logError(message: string, error: unknown): void {
  const text = error instanceof Error ? error.message : String(error);
  let safe = redactError(text);
  const erpUri = process.env.ERP_MONGODB?.trim();
  if (erpUri) safe = safe.split(erpUri).join("[redacted]");
  console.error(`[woven-worker] ${new Date().toISOString()} ${message}: ${safe}`);
}

function addUsage(total: TokenUsage, next: TokenUsage): TokenUsage {
  return {
    inputTokens: (total.inputTokens ?? 0) + (next.inputTokens ?? 0),
    textInputTokens: (total.textInputTokens ?? 0) + (next.textInputTokens ?? 0),
    imageInputTokens: (total.imageInputTokens ?? 0) + (next.imageInputTokens ?? 0),
    outputTokens: (total.outputTokens ?? 0) + (next.outputTokens ?? 0),
    imageOutputTokens: (total.imageOutputTokens ?? 0) + (next.imageOutputTokens ?? 0),
    totalTokens: (total.totalTokens ?? 0) + (next.totalTokens ?? 0),
  };
}

function controlDecision(job: BulkJobRecord): ControlDecision {
  if (job.control?.cancelRequested) return "cancel";
  if (job.control?.stopRequested) return "pause";
  return "continue";
}

function stopMode(job: BulkJobRecord): BulkStopMode {
  return job.control?.stopMode ?? "after_current";
}

function pauseReason(job: BulkJobRecord, finishedCurrent: boolean): string {
  if (stopMode(job) === "immediate") {
    return finishedCurrent
      ? "Paused immediately. The request that was already running finished safely and its result was saved for review. The remaining queue is saved."
      : "Paused immediately. No new generation requests were scheduled. The remaining queue is saved.";
  }
  return "Stopped after the current image. Its output was saved and the remaining queue is saved.";
}

function syncRunningStatus(job: BulkJobRecord): void {
  const now = new Date().toISOString();
  job.updatedAt = now;
  if (!RUNNING_STATUSES.has(job.status)) return;
  if (job.control?.cancelRequested) job.status = "cancelling";
  else if (job.control?.stopRequested) job.status = "pause_requested";
  else job.status = "processing";
}

async function persistRunning(job: BulkJobRecord): Promise<void> {
  syncRunningStatus(job);
  await saveBulkJob(job);
}

/**
 * Adopts control flags, review decisions, upload state and manual edits saved
 * from the dashboard while the worker is running so a worker save never
 * overwrites user actions taken during the batch.
 */
async function mergeStoredState(job: BulkJobRecord): Promise<void> {
  let stored: BulkJobRecord | null = null;
  try {
    stored = await getBulkJobById(job.id);
  } catch (error) {
    logError(`bulk job ${job.id} could not refresh dashboard state`, error);
    return;
  }
  if (!stored) return;

  job.control = { ...(stored.control ?? {}) };
  if (stored.uploadMode) job.uploadMode = stored.uploadMode;

  if (stored.status === "cancelling" || stored.status === "pause_requested") {
    job.status = stored.status;
  } else if (stored.status === "paused") {
    job.status = "paused";
  } else if (stored.status === "resuming" && job.status !== "processing") {
    job.status = "resuming";
  }

  for (const item of job.items) {
    const fresh = stored.items.find((entry) => entry.id === item.id);
    if (!fresh) continue;

    const freshDescription = fresh.manualDescription?.trim() || undefined;
    const currentDescription = item.manualDescription?.trim() || undefined;
    if (freshDescription !== currentDescription) {
      item.manualDescription = freshDescription;
      item.erpMatchStatus = fresh.erpMatchStatus;
      item.erpMatchCode = fresh.erpMatchCode;
      item.reviewRequired = fresh.reviewRequired;
      item.reviewReason = fresh.reviewReason;
    }

    // User-owned review / upload / regeneration state.
    item.reviewStatus = fresh.reviewStatus;
    item.rejectionReason = fresh.rejectionReason;
    item.rejectionNote = fresh.rejectionNote;
    item.rejectedAt = fresh.rejectedAt;
    item.approvedVersionId = fresh.approvedVersionId;
    item.approvedImageUrl = fresh.approvedImageUrl;
    item.approvedImageUrls = fresh.approvedImageUrls;
    item.approvedAt = fresh.approvedAt;
    item.uploadState = fresh.uploadState;
    item.uploadedUrl = fresh.uploadedUrl;
    item.uploadedUrls = fresh.uploadedUrls;
    item.uploadedKey = fresh.uploadedKey;
    item.uploadedKeys = fresh.uploadedKeys;
    item.uploadedAt = fresh.uploadedAt;
    item.uploadFlagged = fresh.uploadFlagged;
    item.uploadFlagReason = fresh.uploadFlagReason;
    item.uploadRemovedAt = fresh.uploadRemovedAt;
    item.regenerateRequested = fresh.regenerateRequested;
    item.regenerateReason = fresh.regenerateReason;
    item.regenerateRequestedAt = fresh.regenerateRequestedAt;
    item.lastRegenerationError = fresh.lastRegenerationError;
    item.retryCount = fresh.retryCount;

    if (fresh.versions?.length) {
      const byId = new Map(itemVersions(item).map((version) => [version.id, version]));
      for (const version of fresh.versions) {
        const existing = byId.get(version.id);
        if (!existing) byId.set(version.id, version);
        else if (existing.status === "completed" && version.status !== "completed") {
          byId.set(version.id, version);
        }
      }
      item.versions = [...byId.values()].sort((a, b) => a.version - b.version);
    }
  }
}

async function finalizePaused(job: BulkJobRecord, reason: string): Promise<void> {
  recalculateJobTotals(job);
  const now = new Date().toISOString();
  job.control = {
    ...(job.control ?? {}),
    stopRequested: false,
    pausedAt: now,
    pausedReason: reason,
  };
  job.status = "paused";
  job.error = undefined;
  job.updatedAt = now;
  job.lease = undefined;
  await saveBulkJob(job);
}

function startHeartbeat(job: BulkJobRecord): () => void {
  const timer = setInterval(() => {
    void renewJobLease(job.id, WORKER_INSTANCE_ID)
      .then((lease) => {
        if (lease) job.lease = lease;
      })
      .catch(() => undefined);
  }, HEARTBEAT_INTERVAL_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}

function resetItemToQueued(item: BulkItem): void {
  item.status = "queued";
  item.stage = undefined;
  item.error = undefined;
}

/** True when the stored job is now owned by another live worker. */
async function leaseLost(jobId: string): Promise<boolean> {
  try {
    const stored = await getBulkJobById(jobId);
    if (!stored?.lease) return false;
    if (stored.lease.owner === WORKER_INSTANCE_ID) return false;
    const expires = Date.parse(stored.lease.expiresAt);
    return Number.isFinite(expires) && expires > Date.now();
  } catch {
    return false;
  }
}

/**
 * Processes every product of one bulk job, one at a time. STOP / pause and
 * cancel requests are enforced here in the backend at safe checkpoints.
 */
export async function processBulkJob(
  jobId: string,
  deps: BulkProcessorDeps = {},
): Promise<void> {
  let job: BulkJobRecord | null = null;
  try {
    job = await acquireJobLease(jobId, WORKER_INSTANCE_ID);
  } catch (error) {
    logError(`bulk job ${jobId} lease could not be acquired`, error);
    return;
  }
  if (!job) {
    log(`bulk job ${jobId} is already owned by another worker or missing; skipping`);
    return;
  }

  if (job.status === "paused") {
    log(`bulk job ${jobId} is paused; waiting for RESUME GENERATION`);
    await releaseJobLease(jobId, WORKER_INSTANCE_ID);
    return;
  }
  if (!RUNNING_STATUSES.has(job.status)) {
    log(`bulk job ${jobId} is already ${job.status}; skipping`);
    await releaseJobLease(jobId, WORKER_INSTANCE_ID);
    return;
  }

  const stopHeartbeat = startHeartbeat(job);
  try {
    resetInterruptedItems(job);
    await mergeStoredState(job);
    const initialDecision = controlDecision(job);
    if (initialDecision === "cancel") {
      await finalizeCancelledJob(job);
      log(`bulk job ${jobId} cancelled before processing started`);
      return;
    }
    if (initialDecision === "pause") {
      await finalizePaused(job, pauseReason(job, false));
      log(`bulk job ${jobId} paused before processing started`);
      return;
    }

    job.status = "processing";
    job.startedAt ??= new Date().toISOString();
    job.updatedAt = new Date().toISOString();
    job.error = undefined;
    job.lease = job.lease ?? {
      owner: WORKER_INSTANCE_ID,
      heartbeatAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 180_000).toISOString(),
    };
    await saveBulkJob(job);
    log(`bulk job ${jobId} started (${job.totalItems} products)`);

    if (job.automation) await processAutomationJob(job, deps);
    else await processManualJob(job, deps);
  } catch (error) {
    logError(`bulk job ${jobId} crashed`, error);
    throw error;
  } finally {
    stopHeartbeat();
    await releaseJobLease(jobId, WORKER_INSTANCE_ID).catch(() => undefined);
  }
}

async function processManualJob(job: BulkJobRecord, deps: BulkProcessorDeps): Promise<void> {
  const runGeneration = deps.executeGeneration ?? executeGeneration;
  let fatalCode: string | null = null;
  let fatalMessage = "";
  let usage: TokenUsage = job.usage ?? {};

  for (const item of job.items) {
    if (item.status !== "queued") continue;

    await mergeStoredState(job);
    const decisionBefore = controlDecision(job);
    if (decisionBefore === "cancel") {
      await finalizeCancelledJob(job);
      log(`bulk job ${job.id} cancelled`);
      return;
    }
    if (decisionBefore === "pause") {
      await finalizePaused(job, pauseReason(job, false));
      log(`bulk job ${job.id} paused before item ${item.index + 1}`);
      return;
    }
    if (await leaseLost(job.id)) {
      log(`bulk job ${job.id} lease was taken over; stopping`);
      return;
    }

    if (fatalCode) {
      item.status = "failed";
      item.error = fatalMessage;
      recalculateJobTotals(job);
      await persistRunning(job);
      continue;
    }

    item.status = "processing";
    item.error = undefined;
    item.stage = "Generating image";
    await persistRunning(job);

    let result: Awaited<ReturnType<typeof executeGeneration>>;
    try {
      result = await runGeneration(job.userId, bulkItemInput(job, item));
    } catch (error) {
      logError(`bulk job ${job.id} item ${item.index + 1} crashed`, error);
      result = {
        ok: false,
        status: 500,
        error: "The worker hit an unexpected error on this product.",
      };
    }

    // Re-read control flags: the user may have pressed STOP/CANCEL while the
    // provider request was in flight (the provider cannot cancel it).
    await mergeStoredState(job);
    const decisionAfter = controlDecision(job);
    const pausedDuringRequest = decisionAfter === "pause" && stopMode(job) === "immediate";

    if (result.ok) {
      const generation = result.generation;
      const imageUrls = generation.generatedImageUrls ?? [];
      const version = recordGeneratedVersion(item, {
        generationId: generation.id,
        imageUrls,
        source: "initial",
        requestId: `bulk:${job.id}:${item.id}`,
        templateName: job.templateName,
        quarantined: pausedDuringRequest || undefined,
        quarantineReason: pausedDuringRequest
          ? "Completed while an immediate pause was requested. The result was preserved and held for review."
          : undefined,
      });
      item.status = "completed";
      item.stage = undefined;
      item.reviewStatus = item.reviewStatus ?? "pending";
      item.uploadState = item.uploadState ?? "not_uploaded";
      item.generatedImageUrl = version.imageUrls[0];
      if (result.duplicate !== true) {
        usage = addUsage(usage, generation.usage);
        job.usage = usage;
        job.costUsd += generation.costUsd;
        job.costInr = job.costUsd * job.usdToInr;
      }
      log(`bulk job ${job.id} item ${item.index + 1}/${job.totalItems} completed`);
    } else {
      item.status = "failed";
      item.error = result.error;
      item.stage = undefined;
      logError(`bulk job ${job.id} item ${item.index + 1}/${job.totalItems} failed`, new Error(result.error));
      if (result.code && FATAL_CODES.has(result.code)) {
        fatalCode = result.code;
        fatalMessage = `Skipped: ${result.error}`;
      }
    }

    recalculateJobTotals(job);
    await persistRunning(job);

    if (decisionAfter === "cancel") {
      await finalizeCancelledJob(job);
      log(`bulk job ${job.id} cancelled`);
      return;
    }
    if (decisionAfter === "pause") {
      await finalizePaused(job, pauseReason(job, true));
      log(
        pausedDuringRequest
          ? `bulk job ${job.id} paused immediately; in-flight result saved for review`
          : `bulk job ${job.id} stopped after item ${item.index + 1}`,
      );
      return;
    }

    await processPendingRegenerations(job, deps);
  }

  await finishCatalogRun(job, deps, "bulk job");
}

/** Shared end-of-run handling: inline regenerations, control checks, final status. */
async function finishCatalogRun(
  job: BulkJobRecord,
  deps: BulkProcessorDeps,
  label: string,
): Promise<void> {
  await mergeStoredState(job);
  if (controlDecision(job) === "continue") {
    await processPendingRegenerations(job, deps);
  }
  await mergeStoredState(job);
  const decision = controlDecision(job);
  if (decision === "cancel") {
    await finalizeCancelledJob(job);
    log(`${label} ${job.id} cancelled`);
    return;
  }
  if (decision === "pause") {
    await finalizePaused(job, pauseReason(job, false));
    log(`${label} ${job.id} paused`);
    return;
  }
  recalculateJobTotals(job);
  job.status =
    job.failedItems === 0 ? "completed" : job.completedItems > 0 ? "completed_with_errors" : "failed";
  job.finishedAt = new Date().toISOString();
  job.updatedAt = job.finishedAt;
  job.lease = undefined;
  await saveBulkJob(job);
  log(
    `${label} ${job.id} finished: ${job.status} (${job.completedItems} ready, ${job.skippedItems ?? 0} skipped, ${job.needsReviewItems ?? 0} needs review, ${job.failedItems} failed)`,
  );
}

/**
 * Updates the per-product catalog history record so folder stats and the
 * "skip previously generated products" rule stay accurate. Existing record
 * fields (ERP snapshot, manual description, generated image, fidelity) are
 * merged so refresh operations never drop earlier metadata.
 */
async function updateCatalogRegistry(
  job: BulkJobRecord,
  item: BulkItem,
  status: CatalogProductStatus,
  extra: {
    error?: string;
    generationId?: string;
    templateId?: string;
    productKind?: CatalogProductKind;
    outputPrefix?: string;
  } = {},
): Promise<void> {
  if (!item.sourceFolder || !item.sourceProductKey) return;
  const id = catalogProductId(job.userId, item.sourceFolder, item.sourceProductKey);
  const existing = await getCatalogProduct(id).catch(() => null);
  await saveCatalogProduct({
    ...(existing ?? {}),
    id,
    kind: "catalog-product",
    userId: job.userId,
    folder: item.sourceFolder,
    productKey: item.sourceProductKey,
    label: item.label,
    imageKeys: item.sourceImageKeys ?? existing?.imageKeys ?? [],
    status,
    jobId: job.id,
    generationId: extra.generationId ?? item.generationId ?? existing?.generationId,
    templateId: extra.templateId ?? item.selectedTemplateId ?? existing?.templateId,
    productKind: extra.productKind ?? item.productKind ?? existing?.productKind,
    outputPrefix: extra.outputPrefix ?? item.outputPrefix ?? existing?.outputPrefix,
    error: extra.error,
    barcode: item.barcode ?? existing?.barcode,
    erpMatchStatus: item.erpMatchStatus ?? existing?.erpMatchStatus,
    erpMatchCode: item.erpMatchCode ?? existing?.erpMatchCode,
    erp: item.erp ?? existing?.erp,
    erpFingerprint: item.erpFingerprint ?? existing?.erpFingerprint,
    generatedErpFingerprint: item.generatedErpFingerprint ?? existing?.generatedErpFingerprint,
    erpSyncedAt: item.erpSyncedAt ?? existing?.erpSyncedAt,
    erpChanged: item.erpChanged ?? existing?.erpChanged ?? false,
    manualDescription: item.manualDescription ?? existing?.manualDescription,
    analysis: item.analysis ?? existing?.analysis,
    selectedTemplateName: item.selectedTemplateName ?? existing?.selectedTemplateName,
    prompt: item.prompt ?? existing?.prompt,
    generatedImageUrl: item.generatedImageUrl ?? existing?.generatedImageUrl,
    fidelityCheck: item.fidelityCheck ?? existing?.fidelityCheck,
    reviewReason: status === "needs_review" ? item.reviewReason : undefined,
    updatedAt: new Date().toISOString(),
  });
}

async function failAutomationItem(
  job: BulkJobRecord,
  item: BulkItem,
  error: string,
): Promise<void> {
  item.status = "failed";
  item.error = error;
  item.stage = undefined;
  await updateCatalogRegistry(job, item, "failed", { error });
}

/** Flags a product for human review instead of guessing or spending money on it. */
async function markAutomationItemNeedsReview(
  job: BulkJobRecord,
  item: BulkItem,
  reason: string,
): Promise<void> {
  item.status = "needs_review";
  item.stage = undefined;
  item.error = undefined;
  item.reviewRequired = true;
  item.reviewReason = reason;
  await updateCatalogRegistry(job, item, "needs_review");
}

/** Applies one live ERP resolution to the job item (read-only snapshot + status). */
function applyErpResolution(item: BulkItem, resolution: ErpResolution | undefined, now: string): void {
  if (!resolution) return;
  item.erpMatchStatus = resolution.status;
  item.erpMatchCode = resolution.matchCode;
  if (resolution.snapshot) {
    item.erp = { ...resolution.snapshot, fetchedAt: now };
    item.erpFingerprint = resolution.snapshot.fingerprint;
  } else {
    item.erp = undefined;
    item.erpFingerprint = undefined;
  }
  item.erpSyncedAt = now;
  if (item.manualDescription?.trim()) {
    item.erpMatchStatus = "manual";
    item.erpMatchCode = ERP_MATCH_CODES.manual;
  }
}

/**
 * Regenerates one product from its original uploaded source images. The
 * previous version stays intact until the replacement succeeds and the user
 * reviews the new version.
 */
async function regenerateItem(
  job: BulkJobRecord,
  item: BulkItem,
  deps: BulkProcessorDeps,
): Promise<{ ok: boolean; error?: string }> {
  const runGeneration = deps.executeGeneration ?? executeGeneration;
  const runFidelity = deps.checkFidelity ?? checkProductFidelity;
  const previous = activeVersion(item);
  if (!previous && !item.generatedImageUrl) {
    return { ok: false, error: "This product has no generated image to replace." };
  }
  const attempt = (item.retryCount ?? 0) + 1;
  let input: GenerateInput;
  let outputPrefix: string | undefined;

  if (job.automation) {
    const automation = job.automation;
    const templateId = item.selectedTemplateId ?? job.templateId;
    const template = await getTemplate(templateId);
    if (!template) {
      item.retryCount = attempt;
      item.lastRegenerationError = "The prompt template for this product is no longer available.";
      item.regenerateRequested = false;
      return { ok: false, error: item.lastRegenerationError };
    }
    const attributes = item.analysis ?? {};
    const kind: CatalogProductKind = item.productKind ?? "saree";
    const manualDescription = item.manualDescription?.trim() || undefined;
    const baseProfile = catalogProductProfile(kind, attributes, manualDescription);
    const customProfiles: ModelProfile[] = (await listCustomModels()).map((model) => ({
      id: model.id,
      name: model.name,
      group: model.group as ModelProfile["group"],
      description: model.description,
      skinTone: "",
      hair: "",
      body: "",
      prompt: model.prompt,
      custom: true,
    }));
    const backgroundId = automation.backgroundId ?? baseProfile.backgroundId;
    const background =
      BACKGROUNDS.find((entry) => entry.id === backgroundId) ?? BACKGROUNDS[0];
    const subject =
      findSubject(automation.subjectId ?? baseProfile.subjectId, customProfiles) ??
      findSubject(baseProfile.subjectId, customProfiles);
    const profile = {
      ...baseProfile,
      subjectId: subject?.id ?? baseProfile.subjectId,
      backgroundId: background.id,
    };
    const imagesPerBarcode = Math.max(
      1,
      Math.min(4, automation.imagesPerBarcode ?? job.input.count ?? 1),
    );
    const qualityOption =
      QUALITY_OPTIONS.find((entry) => entry.id === job.input.quality) ?? QUALITY_OPTIONS[1];
    const aspect =
      ASPECT_OPTIONS.find((entry) => entry.id === job.input.aspectRatio) ?? ASPECT_OPTIONS[0];
    const erpContext = buildErpPromptContext({
      barcode: item.barcode,
      snapshot: item.erp,
      manualDescription,
      fallback: job.automation.allowMissingErpFallback,
    });
    const requestId = catalogRequestId({
      userId: job.userId,
      folder: item.sourceFolder ?? "",
      productKey: item.sourceProductKey ?? item.id,
      erpFingerprint: item.erpFingerprint,
      configKey: `${JSON.stringify([
        job.input.provider,
        template.id,
        profile.category,
        profile.subjectId,
        profile.backgroundId,
        profile.poseId,
        profile.lighting,
        qualityOption.id,
        aspect.id,
        imagesPerBarcode,
        manualDescription ?? "",
      ])}|regen:${attempt}`,
    });
    outputPrefix =
      item.outputPrefix ??
      (automation.source === "excel"
        ? excelOutputPrefix(
            item.sourceFolder ?? "",
            item.barcode ?? item.sourceProductKey ?? item.id,
          )
        : automationOutputPrefix(item.sourceFolder ?? ""));
    input = bulkItemInput(
      {
        id: job.id,
        input: {
          ...job.input,
          templateId: template.id,
          category: profile.category,
          subjectId: profile.subjectId,
          backgroundId: profile.backgroundId,
          poseId: profile.poseId,
          lighting: profile.lighting,
          quality: qualityOption.id,
          aspectRatio: aspect.id,
          count: imagesPerBarcode,
          attributes,
        },
      },
      { ...item, productImages: item.productImages.slice(0, 4) },
      { requestId, erpContext },
    );
  } else {
    input = bulkItemInput(job, item, {
      requestId: bulkRegenerationRequestId(job.id, item.id, attempt),
    });
  }

  let result: Awaited<ReturnType<typeof executeGeneration>>;
  try {
    result = await runGeneration(job.userId, input, outputPrefix ? { outputPrefix } : undefined);
  } catch (error) {
    logError(`bulk job ${job.id} item ${item.index + 1} regeneration crashed`, error);
    result = { ok: false, status: 500, error: "The worker hit an unexpected error while regenerating this product." };
  }

  if (!result.ok) {
    item.retryCount = attempt;
    item.lastRegenerationError = result.error;
    item.regenerateRequested = false;
    item.regenerateRequestedAt = undefined;
    item.stage = undefined;
    logError(`bulk job ${job.id} item ${item.index + 1} regeneration failed`, new Error(result.error));
    return { ok: false, error: result.error };
  }

  const generation = result.generation;
  const duplicate = result.duplicate === true;
  let fidelityCheck: FidelityCheckLike | undefined;
  const firstUrl = generation.generatedImageUrls[0];
  if (job.automation && firstUrl) {
    try {
      const generatedImage = await downloadImageSource(firstUrl);
      fidelityCheck = await runFidelity({
        provider: job.input.provider,
        generatedImage,
        expected: { ...(item.analysis ?? {}), category: item.analysis?.category ?? item.productKind },
        productKind: item.productKind,
        fabricType: item.erp?.fabricType,
      });
      if (fidelityCheck.costUsd) {
        job.costUsd += fidelityCheck.costUsd;
        job.costInr = job.costUsd * job.usdToInr;
        item.costUsd = (item.costUsd ?? 0) + fidelityCheck.costUsd;
      }
    } catch (error) {
      logError(`bulk job ${job.id} regeneration fidelity check could not run`, error);
    }
  }

  const priorUpload = item.uploadState;
  const version = recordGeneratedVersion(item, {
    generationId: generation.id,
    imageUrls: generation.generatedImageUrls ?? [],
    source: "regenerate",
    reason: item.regenerateReason,
    requestId: input.requestId,
    templateName: item.selectedTemplateName ?? job.templateName,
    fidelityCheck,
  });
  item.status = "completed";
  item.stage = undefined;
  item.error = undefined;
  item.reviewStatus = "pending";
  item.rejectionReason = undefined;
  item.rejectionNote = undefined;
  item.rejectedAt = undefined;
  item.approvedVersionId = undefined;
  item.approvedImageUrl = undefined;
  item.approvedImageUrls = undefined;
  item.approvedAt = undefined;
  item.regenerateRequested = false;
  item.regenerateReason = undefined;
  item.regenerateRequestedAt = undefined;
  item.lastRegenerationError = undefined;
  item.retryCount = attempt;
  if (priorUpload === "uploaded") {
    // The old Cloudflare object stays in place for review; the replacement is not uploaded yet.
    item.uploadState = "not_uploaded";
    item.uploadFlagged = true;
    item.uploadFlagReason =
      "A previous version was uploaded to Cloudflare R2. The replacement has not been uploaded yet; the old file requires review or explicit removal.";
  } else if (priorUpload === undefined || priorUpload === "removed") {
    item.uploadState = "not_uploaded";
  }
  if (!duplicate) {
    job.usage = addUsage(job.usage ?? {}, generation.usage);
    job.costUsd += generation.costUsd;
    job.costInr = job.costUsd * job.usdToInr;
    item.costUsd = (item.costUsd ?? 0) + generation.costUsd;
  }
  if (job.automation) {
    await updateCatalogRegistry(job, item, "generated", {
      generationId: version.generationId,
      templateId: item.selectedTemplateId,
    });
  }
  log(
    `bulk job ${job.id} item ${item.index + 1} regenerated (version ${version.version}${version.fidelityCheck?.passed === false ? ", fidelity flagged" : ""})`,
  );
  return { ok: true };
}

type FidelityCheckLike = NonNullable<BulkItem["fidelityCheck"]>;

/**
 * Processes regeneration requests queued from the review board while a job is
 * running or paused. Stops starting new replacements as soon as STOP or CANCEL
 * is requested.
 */
async function processPendingRegenerations(
  job: BulkJobRecord,
  deps: BulkProcessorDeps,
): Promise<number> {
  let processed = 0;
  for (const item of job.items) {
    if (!item.regenerateRequested) continue;
    if (item.status !== "completed" && item.status !== "failed") continue;
    await mergeStoredState(job);
    const decision = controlDecision(job);
    if (decision !== "continue") return processed;
    if (!item.regenerateRequested) continue;
    if (item.reviewStatus === "approved") {
      // An approved image is never overwritten; clear the stale request.
      item.regenerateRequested = false;
      continue;
    }
    if (item.status === "completed" && !activeVersion(item) && !item.generatedImageUrl) {
      item.regenerateRequested = false;
      continue;
    }
    item.stage = "Regenerating image";
    await persistRunning(job);
    const result = await regenerateItem(job, item, deps);
    if (result.ok) processed += 1;
    recalculateJobTotals(job);
    await persistRunning(job);
  }
  return processed;
}

/**
 * R2 catalog automation pipeline for one job.
 *
 * Workflow per product:
 * extract barcode → read-only ERP barcodeLabel lookup → Print Description →
 * analyze original R2 images → flag ERP/image conflicts → select an existing
 * template → build a product-specific prompt → generate (only if authorized
 * by the job configuration) → fidelity inspection → store output separately.
 * Source images are read-only and ERP data is never modified or fabricated.
 */
async function processAutomationJob(
  job: BulkJobRecord,
  deps: BulkProcessorDeps = {},
): Promise<void> {
  const automation = job.automation;
  if (!automation) return;
  const runGeneration = deps.executeGeneration ?? executeGeneration;
  const runFidelity = deps.checkFidelity ?? checkProductFidelity;

  const provider = job.input.provider;
  const templates = await listTemplates(false);
  const qualityOption =
    QUALITY_OPTIONS.find((item) => item.id === job.input.quality) ?? QUALITY_OPTIONS[1];
  const aspect =
    ASPECT_OPTIONS.find((item) => item.id === job.input.aspectRatio) ?? ASPECT_OPTIONS[0];
  const customProfiles: ModelProfile[] = (await listCustomModels()).map((model) => ({
    id: model.id,
    name: model.name,
    group: model.group as ModelProfile["group"],
    description: model.description,
    skinTone: "",
    hair: "",
    body: "",
    prompt: model.prompt,
    custom: true,
  }));
  const isExcelSource = automation.source === "excel";
  const imagesPerBarcode = Math.max(
    1,
    Math.min(4, automation.imagesPerBarcode ?? job.input.count ?? 1),
  );

  let fatalCode: string | null = null;
  let fatalMessage = "";
  let usage: TokenUsage = job.usage ?? {};

  const queuedItems = job.items.filter((item) => item.status === "queued");

  // Resolve every queued product's barcode against the ERP in batches. When the
  // ERP is temporarily unreachable, keep going for products that already carry
  // the Print Description snapshot captured during validation (stored on the
  // job item) and block only products without any description context.
  const erpMap = new Map<string, ErpResolution>();
  let erpLive = true;
  let erpUnavailableMessage = "";
  if (queuedItems.length > 0) {
    const erpStatus = await erpCatalogStatus();
    if (!erpStatus.available) {
      erpLive = false;
      erpUnavailableMessage =
        erpStatus.message ?? "The Woven Essence ERP database could not be reached.";
      log(
        `bulk automation job ${job.id}: ERP unreachable, using stored Print Descriptions where available`,
      );
    } else {
      const barcodes: string[] = [];
      for (const item of queuedItems) {
        item.barcode =
          item.barcode ||
          extractProductBarcode(item.sourceProductKey ?? "", item.sourceImageKeys ?? []);
        if (item.barcode) barcodes.push(item.barcode);
      }
      try {
        const resolved = await lookupErpProducts(barcodes);
        for (const [barcode, resolution] of resolved) erpMap.set(barcode, resolution);
      } catch (error) {
        erpLive = false;
        erpUnavailableMessage =
          error instanceof ErpUnavailableError
            ? error.message
            : "The Woven Essence ERP database could not be reached.";
        log(
          `bulk automation job ${job.id}: ERP lookup failed, using stored Print Descriptions where available`,
        );
      }
    }
  }

  for (const item of job.items) {
    if (item.status !== "queued") continue;

    await mergeStoredState(job);
    const decisionBefore = controlDecision(job);
    if (decisionBefore === "cancel") {
      await finalizeCancelledJob(job);
      log(`bulk automation job ${job.id} cancelled`);
      return;
    }
    if (decisionBefore === "pause") {
      await finalizePaused(job, pauseReason(job, false));
      log(`bulk automation job ${job.id} paused before item ${item.index + 1}`);
      return;
    }
    if (await leaseLost(job.id)) {
      log(`bulk automation job ${job.id} lease was taken over; stopping`);
      return;
    }

    if (fatalCode) {
      await failAutomationItem(job, item, fatalMessage);
      job.error = fatalMessage;
      recalculateJobTotals(job);
      await persistRunning(job);
      continue;
    }

    item.status = "processing";
    item.error = undefined;
    item.reviewRequired = false;
    item.reviewReason = undefined;
    item.stage = "Fetching source images";
    await persistRunning(job);

    const folder = item.sourceFolder ?? "";
    const folderSelected = folder !== "" && automation.folders.includes(folder);
    const imageKeys = (item.sourceImageKeys ?? []).filter((key) => {
      if (!folderSelected || !key.startsWith(`${CATALOG_R2_PREFIX}${folder}/`)) return false;
      if (isExcelSource) {
        // Excel barcode jobs only ever read images that belong to the exact barcode.
        const barcode = item.barcode ?? "";
        return Boolean(barcode) && isBarcodeImageKey(key, folder, barcode);
      }
      return true;
    });
    if (!folderSelected || imageKeys.length === 0) {
      await failAutomationItem(
        job,
        item,
        "No source images are available for this product inside the selected R2 folder.",
      );
      recalculateJobTotals(job);
      await persistRunning(job);
      continue;
    }

    // ── ERP barcode lookup refresh ──────────────────────────────────────────
    const now = new Date().toISOString();
    item.barcode =
      item.barcode || extractProductBarcode(item.sourceProductKey ?? "", imageKeys);
    const barcodeKey = item.barcode ? normalizeErpBarcode(item.barcode) : "";
    let resolution = erpLive && barcodeKey ? erpMap.get(barcodeKey) : undefined;
    if (erpLive && !resolution && barcodeKey) {
      try {
        const single = await lookupErpProducts([item.barcode ?? barcodeKey]);
        resolution = single.get(barcodeKey);
        if (resolution) erpMap.set(barcodeKey, resolution);
      } catch (error) {
        // The ERP dropped mid-job: keep using the per-product snapshot that
        // was captured during validation instead of failing the batch.
        erpLive = false;
        erpUnavailableMessage =
          error instanceof ErpUnavailableError
            ? error.message
            : "The Woven Essence ERP database could not be reached.";
        log(
          `bulk automation job ${job.id}: ERP unreachable, using stored Print Descriptions where available`,
        );
        resolution = undefined;
      }
    }
    applyErpResolution(item, resolution, now);

    const manualDescription = item.manualDescription?.trim() || undefined;

    if (!erpLive) {
      // ERP unreachable now: rely on the Print Description snapshot captured
      // during validation. Rows without any description are flagged for review.
      const gate = offlineErpGate({
        barcode: item.barcode,
        erpMatchStatus: item.erpMatchStatus,
        erpMatchCode: item.erpMatchCode,
        stored: item.erp,
        manualDescription,
        allowMissingErpFallback: automation.allowMissingErpFallback === true,
        erpMessage: erpUnavailableMessage,
      });
      item.erpMatchStatus = gate.erpMatchStatus;
      item.erpMatchCode = gate.erpMatchCode;
      if (gate.reason) {
        await markAutomationItemNeedsReview(job, item, gate.reason);
        log(
          `bulk automation job ${job.id} item ${item.index + 1}/${job.totalItems} needs review (${item.erpMatchCode})`,
        );
        await persistRunning(job);
        continue;
      }
      await persistRunning(job);
    } else {
      const erpMatchStatus = item.erpMatchStatus ?? "not_found";
      const conflict = erpMatchStatus === "conflict";
      const missing = erpMatchStatus === "not_found" || erpMatchStatus === "print_description_missing";
      if (conflict || (missing && !automation.allowMissingErpFallback && !manualDescription)) {
        const reason =
          resolution?.message ??
          (conflict
            ? `Multiple conflicting ERP records match barcode ${item.barcode}. Flagged for manual review.`
            : `No usable ERP Print Description for barcode ${item.barcode}. Enter a manual description or enable AI-only fallback.`);
        await markAutomationItemNeedsReview(job, item, reason);
        log(
          `bulk automation job ${job.id} item ${item.index + 1}/${job.totalItems} needs review (${item.erpMatchCode})`,
        );
        await persistRunning(job);
        continue;
      }

      await persistRunning(job);
    }

    // ── Download original R2 images (read-only) ─────────────────────────────
    let dataUrls: string[] = [];
    try {
      const sources = await Promise.all(
        imageKeys.slice(0, 3).map((key) => downloadR2Key(key)),
      );
      dataUrls = sources.map(
        (source) => `data:${source.contentType};base64,${source.buffer.toString("base64")}`,
      );
    } catch (error) {
      logError(`bulk automation job ${job.id} source download failed`, error);
      await failAutomationItem(
        job,
        item,
        "The source images could not be read from Cloudflare R2.",
      );
      recalculateJobTotals(job);
      await persistRunning(job);
      continue;
    }

    // ── Checkpoint before the paid analysis request ─────────────────────────
    await mergeStoredState(job);
    const decisionBeforeAnalysis = controlDecision(job);
    if (decisionBeforeAnalysis === "cancel") {
      resetItemToQueued(item);
      await finalizeCancelledJob(job);
      log(`bulk automation job ${job.id} cancelled`);
      return;
    }
    if (decisionBeforeAnalysis === "pause" && stopMode(job) === "immediate") {
      resetItemToQueued(item);
      await finalizePaused(job, pauseReason(job, false));
      log(`bulk automation job ${job.id} paused immediately before analyzing item ${item.index + 1}`);
      return;
    }

    // ── Hybrid AI analysis (ERP context + original photographs) ───────────
    item.stage = "Analyzing product";
    await persistRunning(job);

    const effectiveDescription = manualDescription || item.erp?.printDescription || undefined;
    let attributes: ProductAttributes = {};
    try {
      const hint = presentationHint(automation.presentation);
      const result =
        provider === "gemini"
          ? await analyzeProductWithGemini(dataUrls, hint, effectiveDescription)
          : await analyzeProduct(dataUrls, hint, effectiveDescription);
      attributes = result.attributes ?? {};
      const visionCost = calculateVisionCost(
        result.usage
          ? { input_tokens: result.usage.inputTokens, output_tokens: result.usage.outputTokens }
          : undefined,
        result.model || (provider === "gemini" ? geminiVisionModel() : visionModel()),
      );
      usage = addUsage(usage, result.usage ?? {});
      job.usage = usage;
      job.costUsd += visionCost;
      job.costInr = job.costUsd * job.usdToInr;
      item.costUsd = (item.costUsd ?? 0) + visionCost;
    } catch (error) {
      logError(`bulk automation job ${job.id} item ${item.index + 1} analysis failed`, error);
      const friendly =
        provider === "gemini" ? describeGeminiError(error) : describeOpenAIError(error);
      await failAutomationItem(job, item, friendly.message);
      recalculateJobTotals(job);
      await persistRunning(job);
      if (friendly.code && FATAL_CODES.has(friendly.code)) {
        fatalCode = friendly.code;
        fatalMessage = `Skipped: ${friendly.message}`;
      }
      continue;
    }
    item.analysis = attributes;

    // ERP identity vs observable image appearance: flag instead of silently
    // changing product details.
    const erpConflict = detectErpImageConflict(item.erp, attributes, manualDescription);
    if (erpConflict.conflict) {
      const reason = `ERP information and the original images disagree: ${erpConflict.reasons.join(" ")}`;
      await markAutomationItemNeedsReview(job, item, reason);
      log(
        `bulk automation job ${job.id} item ${item.index + 1}/${job.totalItems} needs review (ERP/image conflict)`,
      );
      await persistRunning(job);
      continue;
    }

    // ── Product classification and template selection ──────────────────────
    item.productKind = detectProductKind(
      attributes,
      item.label,
      automation.presentation,
      effectiveDescription,
    );
    const customTemplateRequested =
      automation.presentation === "custom-template" && Boolean(automation.templateId);
    const template = customTemplateRequested
      ? templates.find((entry) => entry.id === automation.templateId && entry.enabled) ?? null
      : selectTemplateForProduct(templates, item.productKind);
    if (!template) {
      await failAutomationItem(
        job,
        item,
        customTemplateRequested
          ? "The selected custom template is missing or disabled."
          : "No enabled prompt template is available.",
      );
      recalculateJobTotals(job);
      await persistRunning(job);
      continue;
    }
    item.selectedTemplateId = template.id;
    item.selectedTemplateName = template.name;

    const baseProfile = catalogProductProfile(item.productKind, attributes, effectiveDescription);
    const background =
      BACKGROUNDS.find(
        (entry) => entry.id === (automation.backgroundId ?? baseProfile.backgroundId),
      ) ?? BACKGROUNDS[0];
    const subject =
      findSubject(automation.subjectId ?? baseProfile.subjectId, customProfiles) ??
      findSubject(baseProfile.subjectId, customProfiles);
    const profile = {
      ...baseProfile,
      subjectId: subject?.id ?? baseProfile.subjectId,
      backgroundId: background.id,
    };
    const pose = POSES.find((entry) => entry.id === profile.poseId) ?? POSES[0];
    const lighting =
      LIGHTING_OPTIONS.find((entry) => entry.id === profile.lighting) ?? LIGHTING_OPTIONS[0];

    const productSettings: GenerationSettings = {
      generationMode: "reference",
      provider,
      category: profile.category,
      templateId: template.id,
      templateName: template.name,
      subjectId: profile.subjectId,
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

    const erpContext = buildErpPromptContext({
      barcode: item.barcode,
      snapshot: item.erp,
      manualDescription,
      fallback: automation.allowMissingErpFallback,
    });

    const productImages = item.productImages.slice(0, 4);
    const prompt = buildPrompt({
      template,
      settings: productSettings,
      attributes,
      customInstructions: "",
      styleReferenceSupplied: false,
      subjectReferenceSupplied: Boolean(subject?.referenceImage),
      productImageCount: productImages.length,
      outfitType: "",
      subject,
      erp: erpContext,
    });
    item.prompt = prompt;

    if (automation.processingMode === "analyze_only") {
      item.status = "analyzed";
      item.stage = undefined;
      await updateCatalogRegistry(job, item, "analyzed");
      log(
        `bulk automation job ${job.id} item ${item.index + 1}/${job.totalItems} analyzed as ${item.productKind}`,
      );
      recalculateJobTotals(job);
      await persistRunning(job);
      continue;
    }

    const inputImageCount = productImages.length + (subject?.referenceImage ? 1 : 0);
    const estimateUsd = estimateGenerationCost({
      model: job.model,
      quality: qualityOption.id,
      size: aspect.size,
      promptChars: prompt.length,
      inputImageCount,
      outputCount: imagesPerBarcode,
      usdToInr: job.usdToInr,
    }).breakdown.totalUsd;
    let spentUsd = job.costUsd;
    if (automation.maxBudgetUsd > 0 && automation.batchId) {
      // Excel batches are split into child jobs; the budget spans the whole batch.
      const allJobs = await listAllBulkJobs();
      const siblingSpend = allJobs
        .filter(
          (sibling) =>
            sibling.id !== job.id && sibling.automation?.batchId === automation.batchId,
        )
        .reduce((sum, sibling) => sum + (sibling.costUsd ?? 0), 0);
      spentUsd += siblingSpend;
    }
    if (automation.maxBudgetUsd > 0 && spentUsd + estimateUsd > automation.maxBudgetUsd + 1e-9) {
      item.status = "skipped";
      item.error = `Skipped: the maximum generation budget of $${automation.maxBudgetUsd.toFixed(2)} would be exceeded.`;
      item.stage = undefined;
      log(
        `bulk automation job ${job.id} item ${item.index + 1}/${job.totalItems} skipped (budget ${automation.maxBudgetUsd.toFixed(2)} USD)`,
      );
      recalculateJobTotals(job);
      await persistRunning(job);
      continue;
    }

    // ── Checkpoint before the paid generation request ───────────────────────
    await mergeStoredState(job);
    const decisionBeforeGenerate = controlDecision(job);
    if (decisionBeforeGenerate === "cancel") {
      resetItemToQueued(item);
      await finalizeCancelledJob(job);
      log(`bulk automation job ${job.id} cancelled`);
      return;
    }
    if (decisionBeforeGenerate === "pause" && stopMode(job) === "immediate") {
      resetItemToQueued(item);
      await finalizePaused(job, pauseReason(job, false));
      log(`bulk automation job ${job.id} paused immediately before generating item ${item.index + 1}`);
      return;
    }

    item.stage = "Generating catalog image";
    await persistRunning(job);

    const outputPrefix =
      item.outputPrefix ??
      (isExcelSource
        ? excelOutputPrefix(folder, item.barcode ?? item.sourceProductKey ?? item.id)
        : automationOutputPrefix(folder));
    // Deterministic identity: unchanged product + ERP metadata + config maps to
    // the same generation, so no duplicate paid image is created.
    const requestId = catalogRequestId({
      userId: job.userId,
      folder,
      productKey: item.sourceProductKey ?? item.id,
      erpFingerprint: item.erpFingerprint,
      configKey: JSON.stringify([
        provider,
        template.id,
        profile.category,
        profile.subjectId,
        profile.backgroundId,
        profile.poseId,
        profile.lighting,
        qualityOption.id,
        aspect.id,
        imagesPerBarcode,
        manualDescription ?? "",
        `retry:${item.retryCount ?? 0}`,
      ]),
    });
    const input = bulkItemInput(
      {
        id: job.id,
        input: {
          ...job.input,
          templateId: template.id,
          category: profile.category,
          subjectId: profile.subjectId,
          backgroundId: background.id,
          poseId: pose.id,
          lighting: lighting.id,
          quality: qualityOption.id,
          aspectRatio: aspect.id,
          count: imagesPerBarcode,
          attributes,
        },
      },
      { ...item, productImages },
      { requestId, erpContext },
    );

    let result: Awaited<ReturnType<typeof executeGeneration>>;
    try {
      result = await runGeneration(job.userId, input, { outputPrefix });
    } catch (error) {
      logError(`bulk automation job ${job.id} item ${item.index + 1} crashed`, error);
      result = {
        ok: false,
        status: 500,
        error: "The worker hit an unexpected error on this product.",
      };
    }

    // Re-read control flags: a request already sent to the provider cannot be
    // cancelled by the provider, so it is allowed to finish safely.
    await mergeStoredState(job);
    const decisionAfter = controlDecision(job);
    const pausedDuringRequest = decisionAfter === "pause" && stopMode(job) === "immediate";

    if (!result.ok) {
      item.generationId = result.generationId ?? item.generationId;
      await failAutomationItem(job, item, result.error);
      logError(
        `bulk automation job ${job.id} item ${item.index + 1}/${job.totalItems} failed`,
        new Error(result.error),
      );
      if (result.code && FATAL_CODES.has(result.code)) {
        fatalCode = result.code;
        fatalMessage = `Skipped: ${result.error}`;
      }
      recalculateJobTotals(job);
      await persistRunning(job);
      if (decisionAfter === "cancel") {
        await finalizeCancelledJob(job);
        log(`bulk automation job ${job.id} cancelled`);
        return;
      }
      if (decisionAfter === "pause") {
        await finalizePaused(job, pauseReason(job, true));
        log(`bulk automation job ${job.id} paused after item ${item.index + 1}`);
        return;
      }
      continue;
    }

    const generation = result.generation;
    const duplicate = result.duplicate === true;
    item.generationId = generation.id;
    item.outputPrefix = outputPrefix;
    if (!duplicate) {
      usage = addUsage(usage, generation.usage);
      job.usage = usage;
      job.costUsd += generation.costUsd;
      job.costInr = job.costUsd * job.usdToInr;
      item.costUsd = (item.costUsd ?? 0) + generation.costUsd;
      item.generatedErpFingerprint = item.erpFingerprint;
      item.erpChanged = false;
    }

    let version = itemVersions(item).find((entry) => entry.generationId === generation.id);
    if (!version) {
      version = recordGeneratedVersion(item, {
        generationId: generation.id,
        imageUrls: generation.generatedImageUrls ?? [],
        source: "initial",
        requestId,
        templateName: template.name,
        quarantined: pausedDuringRequest || undefined,
        quarantineReason: pausedDuringRequest
          ? "Completed while an immediate pause was requested. The in-flight provider request could not be cancelled, so the result was preserved and held for review."
          : undefined,
      });
    } else {
      item.activeVersionId = version.id;
      item.generatedImageUrl = version.imageUrls[0] ?? item.generatedImageUrl;
    }

    const generatedUrl = version.imageUrls[0] ?? item.generatedImageUrl;
    if (generatedUrl && !duplicate && decisionAfter === "continue") {
      item.stage = "Checking product fidelity";
      await persistRunning(job);
      try {
        const generatedImage = await downloadImageSource(generatedUrl);
        const check = await runFidelity({
          provider,
          generatedImage,
          expected: { ...attributes, category: attributes.category ?? item.productKind },
          productKind: item.productKind,
          fabricType: item.erp?.fabricType,
        });
        version.fidelityCheck = check;
        item.fidelityCheck = check;
        if (check.costUsd) {
          job.costUsd += check.costUsd;
          job.costInr = job.costUsd * job.usdToInr;
          item.costUsd = (item.costUsd ?? 0) + check.costUsd;
        }
      } catch (error) {
        logError(`bulk automation job ${job.id} fidelity check could not run`, error);
        const check = {
          checked: false,
          passed: true,
          issues: [] as string[],
          note: "The generated image could not be re-read for the fidelity check.",
        };
        version.fidelityCheck = check;
        item.fidelityCheck = check;
      }
    }

    if (pausedDuringRequest) {
      version.quarantined = true;
      version.quarantineReason =
        "Completed while an immediate pause was requested. The in-flight provider request could not be cancelled, so the result was preserved and held for review.";
    }
    item.status = "completed";
    item.stage = undefined;
    item.reviewStatus = item.reviewStatus ?? "pending";
    item.uploadState = item.uploadState ?? "not_uploaded";
    item.generatedImageUrl = version.imageUrls[0] ?? item.generatedImageUrl;

    const fidelityFailed = version.fidelityCheck?.checked === true && version.fidelityCheck.passed === false;
    if (fidelityFailed) {
      const issues = version.fidelityCheck?.issues ?? [];
      const message = `The generated image failed the product fidelity check${issues.length ? `: ${issues.join(" ")}` : "."}`;
      item.reviewRequired = true;
      item.reviewReason = message;
      logError(`bulk automation job ${job.id} item ${item.index + 1} fidelity check failed`, new Error(message));
      await updateCatalogRegistry(job, item, "needs_review");
    } else {
      item.reviewRequired = false;
      item.reviewReason = undefined;
      await updateCatalogRegistry(job, item, "generated");
    }
    log(
      `bulk automation job ${job.id} item ${item.index + 1}/${job.totalItems} ${duplicate ? "reused existing generation" : "generated"} (${item.productKind}, ${template.name})`,
    );

    recalculateJobTotals(job);
    await persistRunning(job);

    if (decisionAfter === "cancel") {
      await finalizeCancelledJob(job);
      log(`bulk automation job ${job.id} cancelled`);
      return;
    }
    if (decisionAfter === "pause") {
      await finalizePaused(job, pauseReason(job, true));
      log(
        pausedDuringRequest
          ? `bulk automation job ${job.id} paused immediately; in-flight result saved for review`
          : `bulk automation job ${job.id} stopped after item ${item.index + 1}`,
      );
      return;
    }

    await processPendingRegenerations(job, deps);
  }

  await finishCatalogRun(job, deps, "bulk automation job");
}

/** Processes one regeneration requested from the review board while paused/idle. */
export async function processRegenerationJob(
  jobId: string,
  itemId: string,
  deps: BulkProcessorDeps = {},
): Promise<void> {
  let job: BulkJobRecord | null = null;
  try {
    job = await acquireJobLease(jobId, WORKER_INSTANCE_ID);
  } catch (error) {
    logError(`regeneration lease for job ${jobId} could not be acquired`, error);
    return;
  }
  if (!job) {
    // The catalog worker currently owns this batch; reschedule and let the
    // inline regeneration check pick it up, or try again shortly.
    const stored = await getBulkJobById(jobId).catch(() => null);
    const item = stored?.items.find((entry) => entry.id === itemId);
    if (stored && item?.regenerateRequested && stored.status !== "cancelled") {
      try {
        await enqueueRegenerationJob(jobId, itemId, { delayMs: 15_000 });
      } catch {
        // The inline check still handles it while the batch runs.
      }
    }
    return;
  }
  const stopHeartbeat = startHeartbeat(job);
  try {
    if (job.status === "cancelled" || job.status === "cancelling") {
      if (job.control?.cancelRequested) await finalizeCancelledJob(job);
      return;
    }
    await mergeStoredState(job);
    const decision = controlDecision(job);
    if (decision === "cancel") {
      await finalizeCancelledJob(job);
      return;
    }
    if (decision === "pause") return;
    const item = job.items.find((entry) => entry.id === itemId);
    if (!item || !item.regenerateRequested) return;
    if (item.status === "processing") return;
    if (item.reviewStatus === "approved") {
      item.regenerateRequested = false;
      await persistRunning(job);
      return;
    }
    item.stage = "Regenerating image";
    await persistRunning(job);
    await regenerateItem(job, item, deps);
    recalculateJobTotals(job);
    await persistRunning(job);
    log(`bulk job ${jobId} regeneration job finished for item ${item.index + 1}`);
  } catch (error) {
    logError(`regeneration job for ${jobId}/${itemId} crashed`, error);
    throw error;
  } finally {
    stopHeartbeat();
    await releaseJobLease(jobId, WORKER_INSTANCE_ID).catch(() => undefined);
  }
}

/**
 * Recovers jobs interrupted by a server/worker restart: stale leases are
 * cleared, mid-flight items return to the pending queue and the saved queue is
 * scheduled again. Pending regeneration requests are rescheduled too.
 */
export async function recoverInterruptedJobs(
  options: { enqueue?: boolean } = {},
): Promise<{ recovered: string[]; regenerations: number }> {
  const enqueue = options.enqueue !== false;
  const jobs = await listAllBulkJobs();
  const recovered: string[] = [];
  let regenerations = 0;
  const now = new Date();
  for (const job of jobs) {
    if (RUNNING_STATUSES.has(job.status)) {
      const lease = job.lease;
      const ownedElsewhere =
        lease &&
        lease.owner !== WORKER_INSTANCE_ID &&
        Number.isFinite(Date.parse(lease.expiresAt)) &&
        Date.parse(lease.expiresAt) > now.getTime();
      if (ownedElsewhere) continue;
      resetInterruptedItems(job);
      job.lease = undefined;
      job.updatedAt = now.toISOString();
      await saveBulkJob(job);
      if (enqueue) {
        try {
          await enqueueBulkJob(job.id, { force: true });
        } catch (error) {
          logError(`could not re-enqueue recovered job ${job.id}`, error);
        }
      }
      recovered.push(job.id);
      log(`recovered interrupted bulk job ${job.id} (${job.status})`);
    }

    if (
      enqueue &&
      job.status !== "cancelled" &&
      job.status !== "processing" &&
      job.status !== "resuming"
    ) {
      for (const item of job.items) {
        if (!item.regenerateRequested) continue;
        if (item.status !== "completed" && item.status !== "failed") continue;
        if (item.reviewStatus === "approved") continue;
        try {
          await enqueueRegenerationJob(job.id, item.id, { delayMs: 5_000 });
          regenerations += 1;
        } catch (error) {
          logError(`could not re-enqueue regeneration for ${job.id}, item ${item.id}`, error);
        }
      }
    }
  }
  return { recovered, regenerations };
}

/** If BullMQ gives up on a job, make sure the stored record is not left "processing". */
async function reconcileFailedJob(jobId: string, error: unknown): Promise<void> {
  try {
    const job = await getBulkJobById(jobId);
    if (!job || !RUNNING_STATUSES.has(job.status)) return;
    const message = redactError(error instanceof Error ? error.message : String(error));
    const reason = `The worker stopped before this product finished: ${message}`;
    for (const item of job.items) {
      if (item.status === "processing") {
        item.status = "failed";
        item.error = reason;
        item.stage = undefined;
        await updateCatalogRegistry(job, item, "failed", { error: reason });
      } else if (item.status === "queued") {
        item.status = "failed";
        item.error = "Skipped: the worker stopped this job.";
        await updateCatalogRegistry(job, item, "failed", { error: item.error });
      }
    }
    recalculateJobTotals(job);
    job.status = job.completedItems > 0 ? "completed_with_errors" : "failed";
    job.error = "The worker stopped before the job finished. Start the worker again and create a new job for the remaining products.";
    job.finishedAt = new Date().toISOString();
    job.updatedAt = job.finishedAt;
    job.lease = undefined;
    await saveBulkJob(job);
  } catch (caught) {
    logError(`could not update failed bulk job ${jobId}`, caught);
  }
}

export function startBulkWorker(): Worker {
  if (!isQueueConfigured()) throw new Error("REDIS_URL is not set.");

  const envConcurrency = Number.parseInt(process.env.BULK_WORKER_CONCURRENCY ?? "", 10);
  const concurrency = Number.isFinite(envConcurrency)
    ? Math.min(8, Math.max(1, envConcurrency))
    : 1;

  const worker = new Worker<BulkQueueJobData>(
    BULK_QUEUE_NAME,
    async (job: Job<BulkQueueJobData>) => {
      const jobId = String(job.data?.jobId ?? job.id ?? "");
      if (!jobId) throw new Error("Queue job has no bulk job id.");
      const isRegeneration = job.name === "regenerate" || job.data?.kind === "regenerate";
      if (isRegeneration) {
        const itemId = String(job.data?.itemId ?? "");
        if (!itemId) throw new Error("Regeneration job has no item id.");
        await processRegenerationJob(jobId, itemId);
        return;
      }
      await processBulkJob(jobId);
    },
    {
      connection: redisConnectionOptions(),
      concurrency,
    },
  );

  startWorkerHeartbeat();

  worker.on("ready", () => {
    log("connected to Redis; waiting for bulk jobs");
    void recoverInterruptedJobs()
      .then((result) => {
        if (result.recovered.length > 0 || result.regenerations > 0) {
          log(
            `crash recovery: re-queued ${result.recovered.length} batch(es), ${result.regenerations} regeneration(s)`,
          );
        }
      })
      .catch((error) => logError("crash recovery failed", error));
  });
  worker.on("active", (job) => log(`picked up ${job.id}`));
  worker.on("failed", (job, error) => {
    logError(`queue job ${job?.id ?? "unknown"} failed`, error);
    if (job?.name === "regenerate") return;
    const jobId = String(job?.data?.jobId ?? job?.id ?? "");
    if (jobId) void reconcileFailedJob(jobId, error);
  });
  worker.on("error", (error) => logError("worker error", error));

  return worker;
}

export type { BulkJobRecord };
