import { Worker, type Job } from "bullmq";
import { bulkItemInput, catalogRequestId } from "./bulk";
import { checkProductFidelity } from "./catalog-fidelity";
import {
  CATALOG_R2_PREFIX,
  ERP_MATCH_CODES,
  automationOutputPrefix,
  catalogProductProfile,
  detectErpImageConflict,
  detectProductKind,
  extractProductBarcode,
  presentationHint,
  selectTemplateForProduct,
} from "./catalog-automation";
import {
  ErpUnavailableError,
  buildErpPromptContext,
  erpCatalogStatus,
  lookupErpProducts,
  normalizeErpBarcode,
  type ErpResolution,
} from "./erp";
import { analyzeProductWithGemini, describeGeminiError, geminiVisionModel } from "./gemini";
import { executeGeneration } from "./generation-core";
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
import { BULK_QUEUE_NAME, isQueueConfigured, redisConnectionOptions } from "./queue";
import { downloadImageSource, downloadR2Key } from "./storage";
import {
  catalogProductId,
  getBulkJobById,
  getCatalogProduct,
  listTemplates,
  saveBulkJob,
  saveCatalogProduct,
} from "./store";
import type {
  BulkItem,
  BulkJobRecord,
  CatalogProductKind,
  CatalogProductStatus,
  GenerationSettings,
  ProductAttributes,
  TokenUsage,
} from "./types";

const FATAL_CODES = new Set(["daily_limit", "monthly_limit", "missing_api_key", "erp_unavailable"]);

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

/**
 * Process all queued products of one bulk job, one at a time. Each product
 * uses the same generation pipeline as the single-image route. A failing
 * product is recorded and does not stop the rest of the job, unless the
 * failure is a spending limit or a missing API key.
 */
export async function processBulkJob(jobId: string): Promise<void> {
  const job = await getBulkJobById(jobId);
  if (!job) {
    log(`bulk job ${jobId} was not found; skipping`);
    return;
  }
  if (job.status !== "queued" && job.status !== "processing") {
    log(`bulk job ${jobId} is already ${job.status}; skipping`);
    return;
  }

  job.status = "processing";
  job.startedAt ??= new Date().toISOString();
  job.updatedAt = new Date().toISOString();
  job.error = undefined;
  await saveBulkJob(job);
  log(`bulk job ${jobId} started (${job.totalItems} products)`);

  if (job.automation) {
    await processAutomationJob(job);
    return;
  }

  let fatalCode: string | null = null;
  let fatalMessage = "";
  let usage: TokenUsage = job.usage ?? {};

  for (const item of job.items) {
    if (item.status !== "queued") continue;

    if (fatalCode) {
      item.status = "failed";
      item.error = fatalMessage;
      job.failedItems += 1;
      job.updatedAt = new Date().toISOString();
      await saveBulkJob(job);
      continue;
    }

    item.status = "processing";
    item.error = undefined;
    job.updatedAt = new Date().toISOString();
    await saveBulkJob(job);

    let result: Awaited<ReturnType<typeof executeGeneration>>;
    try {
      result = await executeGeneration(job.userId, bulkItemInput(job, item));
    } catch (error) {
      logError(`bulk job ${jobId} item ${item.index + 1} crashed`, error);
      result = {
        ok: false,
        status: 500,
        error: "The worker hit an unexpected error on this product.",
      };
    }

    if (result.ok) {
      item.status = "completed";
      item.generationId = result.generation.id;
      job.completedItems += 1;
      usage = addUsage(usage, result.generation.usage);
      job.usage = usage;
      job.costUsd += result.generation.costUsd;
      job.costInr = job.costUsd * job.usdToInr;
      log(`bulk job ${jobId} item ${item.index + 1}/${job.totalItems} completed`);
    } else {
      item.status = "failed";
      item.error = result.error;
      job.failedItems += 1;
      logError(`bulk job ${jobId} item ${item.index + 1}/${job.totalItems} failed`, new Error(result.error));
      if (result.code && FATAL_CODES.has(result.code)) {
        fatalCode = result.code;
        fatalMessage = `Skipped: ${result.error}`;
      }
    }

    job.updatedAt = new Date().toISOString();
    await saveBulkJob(job);
  }

  job.status =
    job.failedItems === 0 ? "completed" : job.completedItems > 0 ? "completed_with_errors" : "failed";
  job.finishedAt = new Date().toISOString();
  job.updatedAt = job.finishedAt;
  await saveBulkJob(job);
  log(`bulk job ${jobId} finished: ${job.status} (${job.completedItems} ready, ${job.failedItems} failed)`);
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
  job.failedItems += 1;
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
  job.needsReviewItems = (job.needsReviewItems ?? 0) + 1;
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
 * Adopts manual product descriptions saved from the dashboard while a job is
 * running so worker saves never overwrite them and items the worker has not
 * reached yet use the new description in the same run.
 */
async function mergeStoredManualEdits(job: BulkJobRecord): Promise<void> {
  let stored: BulkJobRecord | null = null;
  try {
    stored = await getBulkJobById(job.id);
  } catch (error) {
    logError(`bulk automation job ${job.id} could not refresh dashboard edits`, error);
    return;
  }
  if (!stored) return;
  for (const item of job.items) {
    const fresh = stored.items.find((entry) => entry.id === item.id);
    if (!fresh) continue;
    const freshDescription = fresh.manualDescription?.trim() || undefined;
    const currentDescription = item.manualDescription?.trim() || undefined;
    if (freshDescription === currentDescription) continue;
    item.manualDescription = freshDescription;
    item.erpMatchStatus = fresh.erpMatchStatus;
    item.erpMatchCode = fresh.erpMatchCode;
    item.reviewRequired = fresh.reviewRequired;
    item.reviewReason = fresh.reviewReason;
  }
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
async function processAutomationJob(job: BulkJobRecord): Promise<void> {
  const automation = job.automation;
  if (!automation) return;

  const provider = job.input.provider;
  const templates = await listTemplates(false);
  const qualityOption =
    QUALITY_OPTIONS.find((item) => item.id === job.input.quality) ?? QUALITY_OPTIONS[1];
  const aspect =
    ASPECT_OPTIONS.find((item) => item.id === job.input.aspectRatio) ?? ASPECT_OPTIONS[0];

  let fatalCode: string | null = null;
  let fatalMessage = "";
  let usage: TokenUsage = job.usage ?? {};

  const queuedItems = job.items.filter((item) => item.status === "queued");

  // Resolve every queued product's barcode against the ERP in batches. If the
  // ERP is unreachable, pause the whole job before any paid request is made.
  const erpMap = new Map<string, ErpResolution>();
  if (queuedItems.length > 0) {
    const erpStatus = await erpCatalogStatus();
    if (!erpStatus.available) {
      const pauseMessage = `${erpStatus.message ?? "The Woven Essence ERP database could not be reached."} ERP-dependent processing is paused; no images were generated.`;
      for (const item of queuedItems) {
        item.status = "failed";
        item.error = pauseMessage;
        item.stage = undefined;
        item.erpMatchStatus = "unavailable";
        item.erpMatchCode = ERP_MATCH_CODES.unavailable;
        job.failedItems += 1;
        await updateCatalogRegistry(job, item, "failed", { error: pauseMessage });
      }
      job.status = job.completedItems > 0 ? "completed_with_errors" : "failed";
      job.error = pauseMessage;
      job.finishedAt = new Date().toISOString();
      job.updatedAt = job.finishedAt;
      await saveBulkJob(job);
      log(`bulk automation job ${job.id} paused: ERP unavailable`);
      return;
    }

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
      const message =
        error instanceof ErpUnavailableError
          ? error.message
          : "The Woven Essence ERP database could not be reached.";
      fatalCode = "erp_unavailable";
      fatalMessage = `${message} ERP-dependent processing is paused; no images were generated.`;
    }
  }

  for (const item of job.items) {
    if (item.status !== "queued") continue;
    await mergeStoredManualEdits(job);

    if (fatalCode) {
      await failAutomationItem(job, item, fatalMessage);
      if (fatalCode === "erp_unavailable") {
        item.erpMatchStatus = "unavailable";
        item.erpMatchCode = ERP_MATCH_CODES.unavailable;
      }
      job.error = fatalMessage;
      job.updatedAt = new Date().toISOString();
      await saveBulkJob(job);
      continue;
    }

    item.status = "processing";
    item.error = undefined;
    item.reviewRequired = false;
    item.reviewReason = undefined;
    item.stage = "Fetching source images";
    job.updatedAt = new Date().toISOString();
    await saveBulkJob(job);

    const folder = item.sourceFolder ?? "";
    const folderSelected = folder !== "" && automation.folders.includes(folder);
    const imageKeys = (item.sourceImageKeys ?? []).filter(
      (key) => folderSelected && key.startsWith(`${CATALOG_R2_PREFIX}${folder}/`),
    );
    if (!folderSelected || imageKeys.length === 0) {
      await failAutomationItem(
        job,
        item,
        "No source images are available for this product inside the selected R2 folder.",
      );
      job.updatedAt = new Date().toISOString();
      await saveBulkJob(job);
      continue;
    }

    // ── ERP barcode lookup refresh ──────────────────────────────────────────
    const now = new Date().toISOString();
    item.barcode =
      item.barcode ||
      extractProductBarcode(item.sourceProductKey ?? "", imageKeys);
    const barcodeKey = item.barcode ? normalizeErpBarcode(item.barcode) : "";
    let resolution = barcodeKey ? erpMap.get(barcodeKey) : undefined;
    if (!resolution && barcodeKey) {
      try {
        const single = await lookupErpProducts([item.barcode ?? barcodeKey]);
        resolution = single.get(barcodeKey);
        if (resolution) erpMap.set(barcodeKey, resolution);
      } catch (error) {
        const message =
          error instanceof ErpUnavailableError
            ? error.message
            : "The Woven Essence ERP database could not be reached.";
        fatalCode = "erp_unavailable";
        fatalMessage = `${message} ERP-dependent processing is paused; no images were generated.`;
        job.error = fatalMessage;
        item.erpMatchStatus = "unavailable";
        item.erpMatchCode = ERP_MATCH_CODES.unavailable;
        await failAutomationItem(job, item, fatalMessage);
        job.updatedAt = new Date().toISOString();
        await saveBulkJob(job);
        continue;
      }
    }
    applyErpResolution(item, resolution, now);

    const manualDescription = item.manualDescription?.trim() || undefined;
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
      job.updatedAt = new Date().toISOString();
      await saveBulkJob(job);
      continue;
    }

    job.updatedAt = new Date().toISOString();
    await saveBulkJob(job);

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
      job.updatedAt = new Date().toISOString();
      await saveBulkJob(job);
      continue;
    }

    // ── Hybrid AI analysis (ERP context + original photographs) ───────────
    item.stage = "Analyzing product";
    job.updatedAt = new Date().toISOString();
    await saveBulkJob(job);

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
    } catch (error) {
      logError(`bulk automation job ${job.id} item ${item.index + 1} analysis failed`, error);
      const friendly =
        provider === "gemini" ? describeGeminiError(error) : describeOpenAIError(error);
      await failAutomationItem(job, item, friendly.message);
      job.updatedAt = new Date().toISOString();
      await saveBulkJob(job);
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
      job.updatedAt = new Date().toISOString();
      await saveBulkJob(job);
      continue;
    }

    // ── Product classification and template selection ──────────────────────
    item.productKind = detectProductKind(
      attributes,
      item.label,
      automation.presentation,
      effectiveDescription,
    );
    const template = selectTemplateForProduct(templates, item.productKind);
    if (!template) {
      await failAutomationItem(job, item, "No enabled prompt template is available.");
      job.updatedAt = new Date().toISOString();
      await saveBulkJob(job);
      continue;
    }
    item.selectedTemplateId = template.id;
    item.selectedTemplateName = template.name;

    const profile = catalogProductProfile(
      item.productKind,
      attributes,
      effectiveDescription,
    );
    const subject = findSubject(profile.subjectId);
    const background =
      BACKGROUNDS.find((entry) => entry.id === profile.backgroundId) ?? BACKGROUNDS[0];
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
      count: 1,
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
      job.completedItems += 1;
      await updateCatalogRegistry(job, item, "analyzed");
      log(
        `bulk automation job ${job.id} item ${item.index + 1}/${job.totalItems} analyzed as ${item.productKind}`,
      );
      job.updatedAt = new Date().toISOString();
      await saveBulkJob(job);
      continue;
    }

    const inputImageCount = productImages.length + (subject?.referenceImage ? 1 : 0);
    const estimateUsd = estimateGenerationCost({
      model: job.model,
      quality: qualityOption.id,
      size: aspect.size,
      promptChars: prompt.length,
      inputImageCount,
      outputCount: 1,
      usdToInr: job.usdToInr,
    }).breakdown.totalUsd;
    if (automation.maxBudgetUsd > 0 && job.costUsd + estimateUsd > automation.maxBudgetUsd + 1e-9) {
      item.status = "skipped";
      item.error = `Skipped: the maximum generation budget of $${automation.maxBudgetUsd.toFixed(2)} would be exceeded.`;
      item.stage = undefined;
      job.skippedItems = (job.skippedItems ?? 0) + 1;
      log(
        `bulk automation job ${job.id} item ${item.index + 1}/${job.totalItems} skipped (budget ${automation.maxBudgetUsd.toFixed(2)} USD)`,
      );
      job.updatedAt = new Date().toISOString();
      await saveBulkJob(job);
      continue;
    }

    item.stage = "Generating catalog image";
    job.updatedAt = new Date().toISOString();
    await saveBulkJob(job);

    const outputPrefix = automationOutputPrefix(folder);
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
        manualDescription ?? "",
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
          count: 1,
          attributes,
        },
      },
      { ...item, productImages },
      { requestId, erpContext },
    );

    let result: Awaited<ReturnType<typeof executeGeneration>>;
    try {
      result = await executeGeneration(job.userId, input, { outputPrefix });
    } catch (error) {
      logError(`bulk automation job ${job.id} item ${item.index + 1} crashed`, error);
      result = {
        ok: false,
        status: 500,
        error: "The worker hit an unexpected error on this product.",
      };
    }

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
      job.updatedAt = new Date().toISOString();
      await saveBulkJob(job);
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
      item.generatedErpFingerprint = item.erpFingerprint;
      item.erpChanged = false;
    }

    const generatedUrl = generation.generatedImageUrls[0];
    item.generatedImageUrl = generatedUrl ?? item.generatedImageUrl;
    if (generatedUrl && !duplicate) {
      item.stage = "Checking product fidelity";
      job.updatedAt = new Date().toISOString();
      await saveBulkJob(job);
      try {
        const generatedImage = await downloadImageSource(generatedUrl);
        const check = await checkProductFidelity({ provider, generatedImage, expected: attributes });
        item.fidelityCheck = check;
        if (check.costUsd) {
          job.costUsd += check.costUsd;
          job.costInr = job.costUsd * job.usdToInr;
        }
      } catch (error) {
        logError(`bulk automation job ${job.id} fidelity check could not run`, error);
        item.fidelityCheck = {
          checked: false,
          passed: true,
          issues: [],
          note: "The generated image could not be re-read for the fidelity check.",
        };
      }
    }

    const fidelityFailed =
      item.fidelityCheck?.checked === true && item.fidelityCheck.passed === false;
    if (fidelityFailed) {
      const issues = item.fidelityCheck?.issues ?? [];
      const message = `The generated image failed the product fidelity check${issues.length ? `: ${issues.join(" ")}` : "."}`;
      await failAutomationItem(job, item, message);
      logError(`bulk automation job ${job.id} item ${item.index + 1} fidelity check failed`, new Error(message));
    } else {
      item.status = "completed";
      item.stage = undefined;
      job.completedItems += 1;
      await updateCatalogRegistry(job, item, "generated");
      log(
        `bulk automation job ${job.id} item ${item.index + 1}/${job.totalItems} ${duplicate ? "reused existing generation" : "generated"} (${item.productKind}, ${template.name})`,
      );
    }

    job.updatedAt = new Date().toISOString();
    await saveBulkJob(job);
  }

  await mergeStoredManualEdits(job);
  job.status =
    job.failedItems === 0 ? "completed" : job.completedItems > 0 ? "completed_with_errors" : "failed";
  job.finishedAt = new Date().toISOString();
  job.updatedAt = job.finishedAt;
  await saveBulkJob(job);
  log(
    `bulk automation job ${job.id} finished: ${job.status} (${job.completedItems} ready, ${job.skippedItems ?? 0} skipped, ${job.needsReviewItems ?? 0} needs review, ${job.failedItems} failed)`,
  );
}

/** If BullMQ gives up on a job, make sure the stored record is not left "processing". */
async function reconcileFailedJob(jobId: string, error: unknown): Promise<void> {
  try {
    const job = await getBulkJobById(jobId);
    if (!job || (job.status !== "queued" && job.status !== "processing")) return;
    const message = redactError(error instanceof Error ? error.message : String(error));
    const reason = `The worker stopped before this product finished: ${message}`;
    for (const item of job.items) {
      if (item.status === "processing") {
        item.status = "failed";
        item.error = reason;
        item.stage = undefined;
        job.failedItems += 1;
        await updateCatalogRegistry(job, item, "failed", { error: reason });
      } else if (item.status === "queued") {
        item.status = "failed";
        item.error = "Skipped: the worker stopped this job.";
        job.failedItems += 1;
        await updateCatalogRegistry(job, item, "failed", { error: item.error });
      }
    }
    job.status = job.completedItems > 0 ? "completed_with_errors" : "failed";
    job.error = "The worker stopped before the job finished. Start the worker again and create a new job for the remaining products.";
    job.finishedAt = new Date().toISOString();
    job.updatedAt = job.finishedAt;
    await saveBulkJob(job);
  } catch (caught) {
    logError(`could not update failed bulk job ${jobId}`, caught);
  }
}

export function startBulkWorker(): Worker {
  if (!isQueueConfigured()) throw new Error("REDIS_URL is not set.");

  const worker = new Worker(
    BULK_QUEUE_NAME,
    async (job: Job) => {
      const jobId = String(job.data?.jobId ?? job.id ?? "");
      if (!jobId) throw new Error("Queue job has no bulk job id.");
      await processBulkJob(jobId);
    },
    {
      connection: redisConnectionOptions(),
      concurrency: 1,
    },
  );

  worker.on("ready", () => log("connected to Redis; waiting for bulk jobs"));
  worker.on("active", (job) => log(`picked up ${job.id}`));
  worker.on("failed", (job, error) => {
    logError(`queue job ${job?.id ?? "unknown"} failed`, error);
    const jobId = String(job?.data?.jobId ?? job?.id ?? "");
    if (jobId) void reconcileFailedJob(jobId, error);
  });
  worker.on("error", (error) => logError("worker error", error));

  return worker;
}

export type { BulkJobRecord };
