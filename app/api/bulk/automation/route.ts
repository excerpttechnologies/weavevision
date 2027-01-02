import crypto from "node:crypto";
import { NextResponse } from "next/server";
import {
  errorResponse,
  firstIssue,
  logServerError,
  readJson,
  requireBulkApiUser
} from "@/lib/api";
import {
  CATALOG_R2_PREFIX,
  ERP_MATCH_CODES,
  catalogProductProfile,
  naturalCompare,
  selectTemplateForProduct,
  shouldSkipProduct,
  type CatalogFolderProductView,
} from "@/lib/catalog-automation";
import { erpCatalogStatus } from "@/lib/erp";
import { geminiImageModel, hasGeminiKey } from "@/lib/gemini";
import { hasOpenAIKey, imageModel } from "@/lib/openai";
import {
  ASPECT_OPTIONS,
  BACKGROUNDS,
  LIGHTING_OPTIONS,
  POSES,
  QUALITY_OPTIONS,
} from "@/lib/options";
import { estimateGenerationCost } from "@/lib/pricing";
import { buildPrompt, findSubject } from "@/lib/prompt-builder";
import { dispatchBulkJob } from "@/lib/bulk-dispatch";
import { isQueueConfigured } from "@/lib/queue";
import { listCatalogFolders } from "@/lib/r2-catalog";
import { rateLimit } from "@/lib/rate-limit";
import { bulkAutomationCreateSchema } from "@/lib/schemas";
import { isR2Configured } from "@/lib/storage";
import {
  catalogProductId,
  findBulkJobByRequestId,
  getSettings,
  listGenerations,
  listTemplates,
  saveBulkJob,
  saveCatalogProduct,
} from "@/lib/store";
import { summarizeUsage } from "@/lib/usage";
import type {
  AiProvider,
  BulkItem,
  BulkItemStatus,
  BulkJobRecord,
  CatalogProductKind,
  GenerationSettings,
} from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  const auth = await requireBulkApiUser();
  if (auth.response) return auth.response;

  const limit = rateLimit(`bulk-automation:${auth.userId}`, 10, 10 * 60_000);
  if (!limit.ok) {
    return errorResponse(
      `Too many automation jobs. Try again in ${limit.retryAfterSeconds} seconds.`,
      429,
    );
  }

  const parsed = bulkAutomationCreateSchema.safeParse(await readJson(request));
  if (!parsed.success) return errorResponse(firstIssue(parsed.error), 400);
  const body = parsed.data;

  if (!isQueueConfigured()) {
    return errorResponse(
      "Bulk catalog needs a Redis queue. Set REDIS_URL in .env, restart the app, and start the worker with npm run worker.",
      503,
      { code: "queue_not_configured" },
    );
  }

  if (!isR2Configured()) {
    return errorResponse(
      "Cloudflare R2 is not configured on the server. Set the R2 bucket credentials and public URL, then restart the app and worker.",
      503,
      { code: "r2_not_configured" },
    );
  }

  // ERP-dependent processing is paused while the ERP database is unreachable so
  // paid generation never silently proceeds without product verification.
  const erpStatus = await erpCatalogStatus();
  if (!erpStatus.available) {
    return errorResponse(
      erpStatus.message ??
        "The Woven Essence ERP database is unavailable. ERP-dependent processing is paused until the connection is restored.",
      503,
      { code: "erp_unavailable" },
    );
  }

  const resolvedProvider: AiProvider =
    body.provider ??
    ((process.env.DEFAULT_AI_PROVIDER?.trim().toLowerCase() as AiProvider | undefined) ?? "openai");
  if (resolvedProvider !== "openai" && resolvedProvider !== "gemini") {
    return errorResponse(
      `Invalid AI provider "${resolvedProvider}". Must be "openai" or "gemini".`,
      400,
      { code: "invalid_provider" },
    );
  }

  const missingKey = resolvedProvider === "gemini" ? !hasGeminiKey() : !hasOpenAIKey();
  if (missingKey) {
    const envName = resolvedProvider === "gemini" ? "GEMINI_API_KEY" : "OPENAI_API_KEY";
    return errorResponse(
      `${envName} is not set on the server. Add it to .env, restart the app and the worker, then start the automation again.`,
      503,
      { code: "missing_api_key", provider: resolvedProvider },
    );
  }

  if (body.processingMode === "analyze_generate" && body.maxBudgetUsd <= 0) {
    return errorResponse(
      "Set a maximum generation budget greater than 0 to run Analyze & Generate. Use Analyze Only to skip paid generation.",
      400,
      { code: "budget_required" },
    );
  }

  try {
    const existing = await findBulkJobByRequestId(body.requestId, auth.userId);
    if (existing) {
      return NextResponse.json({ job: existing, duplicate: true }, { status: 200 });
    }

    const settings = await getSettings(auth.userId);
    const templates = await listTemplates(false);
    if (!templates.some((template) => template.enabled)) {
      return errorResponse(
        "No enabled prompt template is available. Enable or create one in Prompt Templates first.",
        400,
      );
    }

    const listing = await listCatalogFolders(auth.userId);
    if (!listing.erp.available) {
      return errorResponse(
        listing.erp.message ??
          "The Woven Essence ERP database is unavailable. ERP-dependent processing is paused until the connection is restored.",
        503,
        { code: "erp_unavailable" },
      );
    }
    const listingMap = new Map(listing.folders.map((folder) => [folder.folder, folder]));
    const requestedFolders = [...new Set(body.folders)];
    const missingFolders = requestedFolders.filter((folder) => !listingMap.has(folder));
    if (missingFolders.length > 0) {
      return errorResponse(
        `These R2 folders were not found under ${CATALOG_R2_PREFIX}: ${missingFolders.join(", ")}. Refresh the folder list and try again.`,
        400,
        { code: "folder_not_found" },
      );
    }

    const selectedFolders = requestedFolders.sort(naturalCompare);

    type Candidate = { folder: string; product: CatalogFolderProductView };
    const candidates: Candidate[] = [];
    for (const folderName of selectedFolders) {
      const summary = listingMap.get(folderName);
      if (!summary) continue;
      for (const product of summary.products) {
        if (shouldSkipProduct(product.status, body.skipGenerated, body.processingMode)) continue;
        candidates.push({ folder: folderName, product });
      }
    }

    const limitCount =
      body.productLimit === "all" ? candidates.length : Math.min(body.productLimit, candidates.length);
    const selectedCandidates = candidates.slice(0, limitCount);
    if (selectedCandidates.length === 0) {
      return errorResponse(
        body.skipGenerated
          ? "No products are left to process. Every product in the selected folders was already processed, or the folders contain no product images."
          : "No product images were found in the selected R2 folders.",
        400,
        { code: "no_products" },
      );
    }

    const defaultKind: CatalogProductKind =
      body.presentation === "fabric-photography" ? "fabric" : "saree";
    const defaultTemplate = selectTemplateForProduct(templates, defaultKind);
    if (!defaultTemplate) {
      return errorResponse("No enabled prompt template is available.", 400);
    }

    const defaultProfile = catalogProductProfile(defaultKind, {});
    const subject = findSubject(defaultProfile.subjectId);
    const background =
      BACKGROUNDS.find((item) => item.id === defaultProfile.backgroundId) ?? BACKGROUNDS[0];
    const pose = POSES.find((item) => item.id === defaultProfile.poseId) ?? POSES[0];
    const lighting =
      LIGHTING_OPTIONS.find((item) => item.id === defaultProfile.lighting) ?? LIGHTING_OPTIONS[0];
    const aspect = ASPECT_OPTIONS[0];
    const qualityOption =
      QUALITY_OPTIONS.find((item) => item.id === body.quality) ?? QUALITY_OPTIONS[1];
    const model = resolvedProvider === "gemini" ? geminiImageModel() : imageModel();

    const generationSettings: GenerationSettings = {
      generationMode: "reference",
      provider: resolvedProvider,
      category: defaultProfile.category,
      templateId: defaultTemplate.id,
      templateName: defaultTemplate.name,
      subjectId: defaultProfile.subjectId,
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

    const now = new Date().toISOString();
    let needsReviewItems = 0;
    const items: BulkItem[] = selectedCandidates.map((candidate, index) => {
      const product = candidate.product;
      const manualDescription = product.manualDescription?.trim() || undefined;
      const erpSnapshot = product.erp
        ? { ...product.erp, fetchedAt: product.erp.fetchedAt ?? now }
        : undefined;
      const erpFingerprint = product.erpFingerprint ?? erpSnapshot?.fingerprint;

      let erpMatchStatus = product.erpMatchStatus ?? "not_found";
      let erpMatchCode = product.erpMatchCode;
      if (manualDescription) {
        erpMatchStatus = "manual";
        erpMatchCode = ERP_MATCH_CODES.manual;
      }

      const conflict = erpMatchStatus === "conflict" || erpMatchStatus === "unavailable";
      const missing =
        erpMatchStatus === "not_found" || erpMatchStatus === "print_description_missing";
      const blocked =
        conflict || (missing && !body.allowMissingErpFallback && !manualDescription);

      let status: BulkItemStatus = "queued";
      let reviewRequired = false;
      let reviewReason: string | undefined;
      if (blocked) {
        status = "needs_review";
        reviewRequired = true;
        reviewReason =
          product.erpMessage ??
          (erpMatchStatus === "conflict"
            ? `Multiple conflicting ERP records match barcode ${product.barcode}. Flagged for manual review.`
            : `No usable ERP Print Description for barcode ${product.barcode}. Enter a manual description or enable AI-only fallback.`);
        needsReviewItems += 1;
      }

      return {
        id: crypto.randomUUID(),
        index,
        label: product.label,
        productImages: product.images.slice(0, 4).map((image) => image.url),
        fabricImages: [],
        status,
        createdAt: now,
        sourceFolder: candidate.folder,
        sourceProductKey: product.productKey,
        sourceImageKeys: product.imageKeys,
        barcode: product.barcode,
        erpMatchStatus,
        erpMatchCode,
        erp: erpSnapshot,
        erpFingerprint,
        erpSyncedAt: erpSnapshot?.fetchedAt ?? now,
        manualDescription,
        reviewRequired,
        reviewReason,
      };
    });

    let estimatedCostUsd = 0;
    if (body.processingMode === "analyze_generate") {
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
      for (const item of items) {
        if (item.status !== "queued") continue;
        const inputImageCount =
          Math.min(4, item.productImages.length) + (subject?.referenceImage ? 1 : 0);
        estimatedCostUsd += estimateGenerationCost({
          model,
          quality: qualityOption.id,
          size: aspect.size,
          promptChars: previewPrompt.length,
          inputImageCount,
          outputCount: 1,
          usdToInr: settings.usdToInr,
        }).breakdown.totalUsd;
      }

      const usageSummary = summarizeUsage(await listGenerations(auth.userId), settings);
      if (
        settings.dailyLimitUsd > 0 &&
        usageSummary.today.costUsd + estimatedCostUsd > settings.dailyLimitUsd
      ) {
        return errorResponse(
          `The daily spending limit of $${settings.dailyLimitUsd.toFixed(2)} would be exceeded by this automation. Raise the limit in Settings or lower the product limit / budget.`,
          429,
          { code: "daily_limit" },
        );
      }
      if (
        settings.monthlyLimitUsd > 0 &&
        usageSummary.month.costUsd + estimatedCostUsd > settings.monthlyLimitUsd
      ) {
        return errorResponse(
          `The monthly spending limit of $${settings.monthlyLimitUsd.toFixed(2)} would be exceeded by this automation. Raise the limit in Settings or lower the product limit / budget.`,
          429,
          { code: "monthly_limit" },
        );
      }
    }

    const folderProducts: Record<string, number> = {};
    for (const item of items) {
      if (!item.sourceFolder || item.status !== "queued") continue;
      folderProducts[item.sourceFolder] = (folderProducts[item.sourceFolder] ?? 0) + 1;
    }
    const totalSourceImages = selectedFolders.reduce(
      (sum, name) => sum + (listingMap.get(name)?.totalImages ?? 0),
      0,
    );

    const registryEntry = (item: BulkItem, status: "pending" | "needs_review" | "failed", error?: string) => ({
      id: catalogProductId(auth.userId, item.sourceFolder ?? "", item.sourceProductKey ?? ""),
      kind: "catalog-product" as const,
      userId: auth.userId,
      folder: item.sourceFolder ?? "",
      productKey: item.sourceProductKey ?? "",
      label: item.label,
      imageKeys: item.sourceImageKeys ?? [],
      status,
      jobId: job.id,
      error,
      barcode: item.barcode,
      erpMatchStatus: item.erpMatchStatus,
      erpMatchCode: item.erpMatchCode,
      erp: item.erp,
      erpFingerprint: item.erpFingerprint,
      erpSyncedAt: item.erpSyncedAt,
      manualDescription: item.manualDescription,
      reviewReason: item.reviewReason,
      updatedAt: now,
    });

    const job: BulkJobRecord = {
      id: `bulk-${crypto.randomUUID()}`,
      kind: "bulk-job",
      userId: auth.userId,
      requestId: body.requestId,
      name: body.name.trim(),
      status: "queued",
      uploadMode: body.uploadMode ?? "manual",
      control: {},
      templateId: defaultTemplate.id,
      templateName:
        body.presentation === "auto" ? "Auto-selected per product" : defaultTemplate.name,
      settings: generationSettings,
      input: {
        provider: resolvedProvider,
        templateId: defaultTemplate.id,
        category: defaultProfile.category,
        subjectId: defaultProfile.subjectId,
        backgroundId: defaultProfile.backgroundId,
        poseId: defaultProfile.poseId,
        lighting: defaultProfile.lighting,
        quality: qualityOption.id,
        aspectRatio: aspect.id,
        count: 1,
        customInstructions: "",
        attributes: {},
        outfitType: "",
        styleReferenceUrl: "",
      },
      model,
      items,
      totalItems: items.length,
      completedItems: 0,
      failedItems: 0,
      skippedItems: 0,
      needsReviewItems,
      usage: {},
      estimatedCostUsd,
      costUsd: 0,
      costInr: 0,
      usdToInr: settings.usdToInr,
      automation: {
        source: "r2",
        folders: selectedFolders,
        presentation: body.presentation,
        productLimit: body.productLimit,
        processingMode: body.processingMode,
        skipGenerated: body.skipGenerated,
        maxBudgetUsd: body.maxBudgetUsd,
        totalSourceImages,
        folderProducts,
        allowMissingErpFallback: body.allowMissingErpFallback,
      },
      createdAt: now,
      updatedAt: now,
    };
    await saveBulkJob(job);

    for (const item of items) {
      if (!item.sourceFolder || !item.sourceProductKey) continue;
      await saveCatalogProduct(
        registryEntry(
          item,
          item.status === "needs_review" ? "needs_review" : "pending",
          item.reviewReason,
        ),
      );
    }

    try {
      await dispatchBulkJob(job.id);
    } catch (error) {
      logServerError("enqueue bulk automation job", error);
      const finishedAt = new Date().toISOString();
      const message =
        "The Redis queue could not be reached. Check that Redis is running and that REDIS_URL is correct, then start the automation again.";
      const failed: BulkJobRecord = {
        ...job,
        status: "failed",
        error: message,
        finishedAt,
        updatedAt: finishedAt,
      };
      await saveBulkJob(failed);
      for (const item of items) {
        if (!item.sourceFolder || !item.sourceProductKey) continue;
        await saveCatalogProduct({
          ...registryEntry(item, "failed", message),
          updatedAt: finishedAt,
        });
      }
      return errorResponse(message, 503, { code: "queue_unreachable", jobId: job.id });
    }

    return NextResponse.json({ job }, { status: 201 });
  } catch (error) {
    logServerError("create bulk automation job", error);
    return errorResponse("The automation job could not be created.", 500);
  }
}
