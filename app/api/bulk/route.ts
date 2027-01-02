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
  ASPECT_OPTIONS,
  BACKGROUNDS,
  GARMENT_CATEGORIES,
  LIGHTING_OPTIONS,
  POSES,
  QUALITY_OPTIONS,
} from "@/lib/options";
import { geminiImageModel, hasGeminiKey } from "@/lib/gemini";
import { hasOpenAIKey, imageModel } from "@/lib/openai";
import { buildPrompt, findSubject } from "@/lib/prompt-builder";
import { estimateGenerationCost } from "@/lib/pricing";
import { dispatchBulkJob } from "@/lib/bulk-dispatch";
import { isQueueConfigured } from "@/lib/queue";
import { rateLimit } from "@/lib/rate-limit";
import { BULK_MAX_ITEMS, bulkCreateSchema } from "@/lib/schemas";
import {
  findBulkJobByRequestId,
  getSettings,
  getTemplate,
  listBulkJobs,
  listCustomModels,
  listGenerations,
  saveBulkJob,
} from "@/lib/store";
import { summarizeUsage } from "@/lib/usage";
import type {
  AiProvider,
  BulkJobRecord,
  GenerationSettings,
  ModelProfile,
} from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET() {
  const auth = await requireBulkApiUser();
  if (auth.response) return auth.response;
  try {
    return NextResponse.json({
      jobs: await listBulkJobs(auth.userId),
      queueConfigured: isQueueConfigured(),
      maxItems: BULK_MAX_ITEMS,
    });
  } catch (error) {
    logServerError("list bulk jobs", error);
    return errorResponse("Bulk jobs could not be loaded.", 500);
  }
}

export async function POST(request: Request) {
  const auth = await requireBulkApiUser();
  if (auth.response) return auth.response;

  const limit = rateLimit(`bulk-create:${auth.userId}`, 10, 10 * 60_000);
  if (!limit.ok) {
    return errorResponse(
      `Too many bulk jobs. Try again in ${limit.retryAfterSeconds} seconds.`,
      429,
    );
  }

  const parsed = bulkCreateSchema.safeParse(await readJson(request));
  if (!parsed.success) return errorResponse(firstIssue(parsed.error), 400);
  const body = parsed.data;

  if (!isQueueConfigured()) {
    return errorResponse(
      "Bulk catalog needs a Redis queue. Set REDIS_URL in .env, restart the app, and start the worker with npm run worker.",
      503,
      { code: "queue_not_configured" },
    );
  }

  // Resolve the provider for this job (request → env default → "openai").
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

  // Require only the selected provider's key — no silent fallback.
  const missingKey =
    resolvedProvider === "gemini" ? !hasGeminiKey() : !hasOpenAIKey();
  if (missingKey) {
    const envName = resolvedProvider === "gemini" ? "GEMINI_API_KEY" : "OPENAI_API_KEY";
    return errorResponse(
      `${envName} is not set on the server. Add it to .env, restart the app and the worker, then queue the job again.`,
      503,
      { code: "missing_api_key", provider: resolvedProvider },
    );
  }

  try {
    const existing = await findBulkJobByRequestId(body.requestId, auth.userId);
    if (existing) {
      return NextResponse.json({ job: existing, duplicate: true }, { status: 200 });
    }

    const settings = await getSettings(auth.userId);
    const template = await getTemplate(body.templateId);
    if (!template || !template.enabled) {
      return errorResponse("This prompt template is missing or disabled.", 400);
    }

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
    const subject = findSubject(body.subjectId, customProfiles);
    if (!subject) return errorResponse("Choose a valid model or mannequin.", 400);

    const background = BACKGROUNDS.find((item) => item.id === body.backgroundId);
    if (!background) return errorResponse("Choose a valid background.", 400);

    const pose = POSES.find((item) => item.id === body.poseId);
    if (!pose) return errorResponse("Choose a valid pose.", 400);

    const lighting = LIGHTING_OPTIONS.find((item) => item.id === body.lighting);
    if (!lighting) return errorResponse("Choose a valid lighting option.", 400);

    const category = GARMENT_CATEGORIES.find((item) => item.id === body.category);
    if (!category) return errorResponse("Choose a valid garment category.", 400);

    for (const item of body.items) {
      if (item.productImages.length + item.fabricImages.length > 4) {
        return errorResponse(
          `"${item.label}": use up to four product images in total.`,
          400,
        );
      }
    }

    const aspect = ASPECT_OPTIONS.find((item) => item.id === body.aspectRatio) ?? ASPECT_OPTIONS[0];
    const quality = QUALITY_OPTIONS.find((item) => item.id === body.quality) ?? QUALITY_OPTIONS[1];
    const model = resolvedProvider === "gemini" ? geminiImageModel() : imageModel();

    const generationSettings: GenerationSettings = {
      generationMode: "reference",
      provider: resolvedProvider,
      category: category.id,
      templateId: template.id,
      templateName: template.name,
      subjectId: body.subjectId,
      subjectName: subject.name,
      backgroundId: background.id,
      backgroundName: background.name,
      poseId: pose.id,
      poseName: pose.name,
      lighting: lighting.id,
      quality: quality.id,
      qualityLabel: quality.label,
      aspectRatio: aspect.id,
      size: aspect.size,
      count: body.count,
    };

    const styleReferenceUrl = body.styleReferenceUrl.trim();
    const subjectReferenceSupplied = Boolean(subject.referenceImage);

    // Estimate every product with the same prompt builder the worker uses.
    let estimatedCostUsd = 0;
    for (const item of body.items) {
      const productImageCount = item.productImages.length + item.fabricImages.length;
      const prompt = buildPrompt({
        template,
        settings: generationSettings,
        attributes: body.attributes,
        customInstructions: body.customInstructions,
        styleReferenceSupplied: Boolean(styleReferenceUrl),
        subjectReferenceSupplied,
        productImageCount,
        outfitType: body.outfitType,
        subject,
      });
      estimatedCostUsd += estimateGenerationCost({
        model,
        quality: quality.id,
        size: aspect.size,
        promptChars: prompt.length,
        inputImageCount:
          productImageCount + (styleReferenceUrl ? 1 : 0) + (subjectReferenceSupplied ? 1 : 0),
        outputCount: body.count,
        usdToInr: settings.usdToInr,
      }).breakdown.totalUsd;
    }

    const usageSummary = summarizeUsage(await listGenerations(auth.userId), settings);
    if (
      settings.dailyLimitUsd > 0 &&
      usageSummary.today.costUsd + estimatedCostUsd > settings.dailyLimitUsd
    ) {
      return errorResponse(
        `The daily spending limit of $${settings.dailyLimitUsd.toFixed(2)} would be exceeded by this bulk job. Raise the limit in Settings or add fewer products.`,
        429,
        { code: "daily_limit" },
      );
    }
    if (
      settings.monthlyLimitUsd > 0 &&
      usageSummary.month.costUsd + estimatedCostUsd > settings.monthlyLimitUsd
    ) {
      return errorResponse(
        `The monthly spending limit of $${settings.monthlyLimitUsd.toFixed(2)} would be exceeded by this bulk job. Raise the limit in Settings or add fewer products.`,
        429,
        { code: "monthly_limit" },
      );
    }

    const now = new Date().toISOString();
    const job: BulkJobRecord = {
      id: `bulk-${crypto.randomUUID()}`,
      kind: "bulk-job",
      userId: auth.userId,
      requestId: body.requestId,
      name: body.name.trim(),
      status: "queued",
      uploadMode: body.uploadMode ?? "manual",
      control: {},
      templateId: template.id,
      templateName: template.name,
      settings: generationSettings,
      input: {
        provider: resolvedProvider,
        templateId: template.id,
        category: category.id,
        subjectId: body.subjectId,
        backgroundId: background.id,
        poseId: pose.id,
        lighting: lighting.id,
        quality: quality.id,
        aspectRatio: aspect.id,
        count: body.count,
        customInstructions: body.customInstructions,
        attributes: body.attributes ?? {},
        outfitType: body.outfitType,
        styleReferenceUrl,
      },
      model,
      items: body.items.map((item, index) => ({
        id: crypto.randomUUID(),
        index,
        label: item.label.trim(),
        productImages: item.productImages,
        fabricImages: item.fabricImages,
        status: "queued",
        createdAt: now,
      })),
      totalItems: body.items.length,
      completedItems: 0,
      failedItems: 0,
      usage: {},
      estimatedCostUsd,
      costUsd: 0,
      costInr: 0,
      usdToInr: settings.usdToInr,
      createdAt: now,
      updatedAt: now,
    };
    await saveBulkJob(job);

    try {
      await dispatchBulkJob(job.id);
    } catch (error) {
      logServerError("enqueue bulk job", error);
      const finishedAt = new Date().toISOString();
      const message =
        "The Redis queue could not be reached. Check that Redis is running and that REDIS_URL is correct, then create the job again.";
      const failed: BulkJobRecord = {
        ...job,
        status: "failed",
        error: message,
        finishedAt,
        updatedAt: finishedAt,
      };
      await saveBulkJob(failed);
      return errorResponse(message, 503, { code: "queue_unreachable", jobId: job.id });
    }

    return NextResponse.json({ job }, { status: 201 });
  } catch (error) {
    logServerError("create bulk job", error);
    return errorResponse("The bulk job could not be created.", 500);
  }
}
