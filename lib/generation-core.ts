import crypto from "node:crypto";
import type { z } from "zod";
import {
  ASPECT_OPTIONS,
  BACKGROUNDS,
  GARMENT_CATEGORIES,
  LIGHTING_OPTIONS,
  POSES,
  QUALITY_OPTIONS,
} from "./options";
import { buildPrompt, findSubject } from "./prompt-builder";
import { estimateGenerationCost, tokensToUsd } from "./pricing";
import {
  describeOpenAIError,
  generateProductImages,
  imageModel,
} from "./openai";
import {
  describeGeminiError,
  generateGeminiImages,
  geminiImageModel,
  hasGeminiKey,
} from "./gemini";
import type { generateSchema } from "./schemas";
import {
  findGenerationByRequestId,
  getSettings,
  getTemplate,
  listCustomModels,
  listGenerations,
  saveGeneration,
} from "./store";
import {
  downloadImageSource,
  readModelReferenceImage,
  saveImage,
} from "./storage";
import { summarizeUsage } from "./usage";
import type {
  AiProvider,
  GenerationRecord,
  GenerationSettings,
  ModelProfile,
} from "./types";

export type GenerateInput = z.infer<typeof generateSchema>;

export const MAX_INPUT_IMAGES = 7;

export type ExecuteGenerationResult =
  | { ok: true; generation: GenerationRecord; duplicate?: boolean }
  | {
      ok: false;
      status: number;
      error: string;
      code?: string;
      generationId?: string;
      retryAfterSeconds?: number;
    };

function fail(
  status: number,
  error: string,
  code?: string,
  generationId?: string,
  retryAfterSeconds?: number,
): ExecuteGenerationResult {
  return { ok: false, status, error, code, generationId, retryAfterSeconds };
}

function logError(context: string, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  let safe = message;
  for (const key of [process.env.OPENAI_API_KEY, process.env.GEMINI_API_KEY, process.env.ERP_MONGODB]) {
    if (key?.trim()) safe = safe.split(key).join("[redacted]");
  }
  console.error(`[woven] ${context}: ${safe}`);
}

/**
 * Shared generation pipeline for the single-image route and the bulk worker.
 * It validates the request settings, loads the reference images (product,
 * style and the optional model reference), builds the final prompt, applies
 * the spending limits, calls OpenAI and stores the result.
 */
export async function executeGeneration(
  userId: string,
  body: GenerateInput,
  options: { outputPrefix?: string } = {},
): Promise<ExecuteGenerationResult> {
  const outputPrefix = options.outputPrefix?.trim() || "generated";
  const existing = await findGenerationByRequestId(body.requestId, userId);
  if (existing) {
    if (existing.status === "completed") {
      return { ok: true, generation: existing, duplicate: true };
    }
    if (existing.status === "generating") {
      return fail(
        409,
        "This exact generation request is already in progress. Wait for it to finish instead of sending it again.",
        "generation_in_progress",
        existing.id,
      );
    }
    // A previously failed paid request is never retried automatically: the
    // provider outcome may be unknown, so a retry must use a new request id.
    return fail(
      409,
      "The previous paid generation request for this product failed. Use Retry or Regenerate to start a fresh attempt.",
      "generation_failed",
      existing.id,
    );
  }

  const settings = await getSettings(userId);
  const template = await getTemplate(body.templateId);
  if (!template || !template.enabled) {
    return fail(400, "This prompt template is missing or disabled.");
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
  if (!subject) return fail(400, "Choose a valid model or mannequin.");

  const background = BACKGROUNDS.find((item) => item.id === body.backgroundId);
  if (!background) return fail(400, "Choose a valid background.");

  const pose = POSES.find((item) => item.id === body.poseId);
  if (!pose) return fail(400, "Choose a valid pose.");

  const lighting = LIGHTING_OPTIONS.find((item) => item.id === body.lighting);
  if (!lighting) return fail(400, "Choose a valid lighting option.");

  const category = GARMENT_CATEGORIES.find((item) => item.id === body.category);
  if (!category) return fail(400, "Choose a valid garment category.");

  if (body.fabricImages.length + body.productImages.length > 4) {
    return fail(400, "Use up to four product images in total.");
  }

  const generationMode = body.generationMode ?? "reference";
  if (generationMode === "reference" && body.productImages.length === 0) {
    return fail(400, "Upload a product image for reference-image generation.");
  }

  const aspect = ASPECT_OPTIONS.find((item) => item.id === body.aspectRatio) ?? ASPECT_OPTIONS[0];
  const quality = QUALITY_OPTIONS.find((item) => item.id === body.quality) ?? QUALITY_OPTIONS[1];

  // Resolve provider: request field → env default → "openai"
  const resolvedProvider: AiProvider =
    (body.provider as AiProvider | undefined) ??
    ((process.env.DEFAULT_AI_PROVIDER?.trim().toLowerCase() as AiProvider | undefined) ?? "openai");
  if (resolvedProvider !== "openai" && resolvedProvider !== "gemini") {
    return fail(400, `Invalid AI provider "${resolvedProvider}". Must be "openai" or "gemini".`);
  }

  const model = resolvedProvider === "gemini" ? geminiImageModel() : imageModel();

  let productSources: Awaited<ReturnType<typeof downloadImageSource>>[];
  try {
    productSources = await Promise.all(
      (generationMode === "reference"
        ? [...body.productImages, ...body.fabricImages]
        : []
      ).map((url) => downloadImageSource(url)),
    );
  } catch (error) {
    logError("product reference download", error);
    return fail(400, "A product image could not be read. Upload it again.");
  }

  const warnings: string[] = [];
  let styleSource: Awaited<ReturnType<typeof downloadImageSource>> | null = null;
  if (generationMode === "reference" && body.styleReferenceUrl.trim()) {
    try {
      styleSource = await downloadImageSource(body.styleReferenceUrl.trim());
    } catch (error) {
      logError("style reference download", error);
      warnings.push("The style reference could not be loaded, so the image was generated without it.");
    }
  }

  let subjectSource: Awaited<ReturnType<typeof readModelReferenceImage>> = null;
  if (generationMode === "reference" && subject.referenceImage) {
    try {
      subjectSource = await readModelReferenceImage(subject.referenceImage);
    } catch (error) {
      logError("model reference read", error);
      subjectSource = null;
    }
    if (!subjectSource) {
      warnings.push(
        "The model reference image could not be loaded, so the model appearance came from the text description only.",
      );
    }
  }

  const subjectImageCount = subjectSource ? 1 : 0;
  if (productSources.length + (styleSource ? 1 : 0) + subjectImageCount > MAX_INPUT_IMAGES) {
    return fail(400, "Too many reference images for one request.");
  }

  const generationSettings: GenerationSettings = {
    generationMode,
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

  const prompt = buildPrompt({
    template,
    settings: generationSettings,
    attributes: body.attributes,
    customInstructions: body.customInstructions,
    finalPrompt: body.finalPrompt,
    styleReferenceSupplied:
      generationMode === "reference" &&
      (Boolean(styleSource) || Boolean(body.styleReferenceUrl.trim())),
    subjectReferenceSupplied: Boolean(subjectSource),
    productImageCount: productSources.length,
    outfitType: body.outfitType,
    subject,
    erp: body.erpContext,
  });

  const estimate = estimateGenerationCost({
    model,
    quality: quality.id,
    size: aspect.size,
    promptChars: prompt.length,
    inputImageCount: productSources.length + (styleSource ? 1 : 0) + subjectImageCount,
    outputCount: body.count,
    usdToInr: settings.usdToInr,
  });

  const usageSummary = summarizeUsage(await listGenerations(userId), settings);
  if (
    settings.dailyLimitUsd > 0 &&
    usageSummary.today.costUsd + estimate.breakdown.totalUsd > settings.dailyLimitUsd
  ) {
    return fail(
      429,
      `The daily spending limit of $${settings.dailyLimitUsd.toFixed(2)} would be exceeded. Raise the limit in Settings or try again tomorrow.`,
      "daily_limit",
    );
  }
  if (
    settings.monthlyLimitUsd > 0 &&
    usageSummary.month.costUsd + estimate.breakdown.totalUsd > settings.monthlyLimitUsd
  ) {
    return fail(
      429,
      `The monthly spending limit of $${settings.monthlyLimitUsd.toFixed(2)} would be exceeded. Raise the limit in Settings.`,
      "monthly_limit",
    );
  }

  const now = new Date().toISOString();
  const record: GenerationRecord = {
    id: crypto.randomUUID(),
    kind: "generation",
    userId,
    requestId: body.requestId,
    status: "generating",
    provider: resolvedProvider,
    originalImageUrl: generationMode === "reference" ? body.productImages[0] : undefined,
    productImages: generationMode === "reference" ? body.productImages : [],
    fabricImages: generationMode === "reference" ? body.fabricImages : [],
    styleReferenceUrl:
      generationMode === "reference" && styleSource
        ? body.styleReferenceUrl.trim()
        : undefined,
    subjectReferenceUrl: subjectSource ? subject.referenceImage : undefined,
    generatedImageUrls: [],
    templateId: template.id,
    prompt,
    attributes: body.attributes ?? {},
    erpContext: body.erpContext,
    settings: generationSettings,
    model,
    usage: {},
    estimatedCostUsd: estimate.breakdown.totalUsd,
    costUsd: 0,
    costInr: 0,
    usdToInr: settings.usdToInr,
    durationMs: 0,
    saved: false,
    reviewed: false,
    warning: warnings.join(" ") || undefined,
    createdAt: now,
  };
  await saveGeneration(record);

  try {
    // ── Gemini path ─────────────────────────────────────────────────────────
    if (resolvedProvider === "gemini") {
      if (!hasGeminiKey()) {
        return fail(503, "GEMINI_API_KEY is not set on the server. Add it to .env and restart.", "missing_api_key");
      }
      const geminiResult = await generateGeminiImages({
        prompt,
        // Pass the actual product image bytes so Gemini uses them as reference.
        // productSources already contains the downloaded product + fabric images.
        images: [
          ...productSources.map((source, index) => ({
            buffer: source.buffer,
            contentType: source.contentType,
            filename: `product-reference-${index + 1}.${source.extension}`,
          })),
          ...(styleSource
            ? [
                {
                  buffer: styleSource.buffer,
                  contentType: styleSource.contentType,
                  filename: `style-reference.${styleSource.extension}`,
                },
              ]
            : []),
          ...(subjectSource
            ? [
                {
                  buffer: subjectSource.buffer,
                  contentType: subjectSource.contentType,
                  filename: `model-reference.${subjectSource.extension}`,
                },
              ]
            : []),
        ],
        size: aspect.size,
        quality: quality.id,
        count: body.count,
      });
      const extension = geminiResult.mimeType === "image/jpeg" ? "jpg" : "png";
      const contentType = geminiResult.mimeType;
      const stored = await Promise.all(
        geminiResult.images.map((buffer) => saveImage(buffer, extension, contentType, outputPrefix)),
      );
      const geminiActual = tokensToUsd(
        geminiResult.usage ?? {},
        model,
        geminiResult.images.length,
      );
      const geminiHasUsage = Boolean(
        (geminiResult.usage?.inputTokens ?? 0) > 0 ||
          (geminiResult.usage?.outputTokens ?? 0) > 0 ||
          (geminiResult.usage?.imageOutputTokens ?? 0) > 0,
      );
      const geminiCostUsd = geminiHasUsage
        ? geminiActual.totalUsd
        : estimate.breakdown.totalUsd;
      const completed: GenerationRecord = {
        ...record,
        status: "completed",
        generatedImageUrls: stored.map((item) => item.url),
        usage: geminiResult.usage ?? {},
        costUsd: geminiCostUsd,
        costInr: geminiCostUsd * settings.usdToInr,
        durationMs: geminiResult.durationMs,
        warning:
          [
            ...warnings,
            geminiHasUsage
              ? ""
              : "Gemini did not return token usage, so the stored cost is an estimate.",
          ]
            .filter(Boolean)
            .join(" ") || undefined,
      };
      await saveGeneration(completed);
      return { ok: true, generation: completed };
    }

    // ── OpenAI path ──────────────────────────────────────────────────────────
    const result = await generateProductImages({
      images: [
        ...productSources.map((source, index) => ({
          buffer: source.buffer,
          contentType: source.contentType,
          filename: `product-reference-${index + 1}.${source.extension}`,
        })),
        ...(styleSource
          ? [
              {
                buffer: styleSource.buffer,
                contentType: styleSource.contentType,
                filename: `style-reference.${styleSource.extension}`,
              },
            ]
          : []),
        ...(subjectSource
          ? [
              {
                buffer: subjectSource.buffer,
                contentType: subjectSource.contentType,
                filename: `model-reference.${subjectSource.extension}`,
              },
            ]
          : []),
      ],
      prompt,
      model,
      size: aspect.size,
      quality: quality.id,
      count: body.count,
    });

    const stored = await Promise.all(
      result.images.map((buffer) => saveImage(buffer, "jpg", "image/jpeg", outputPrefix)),
    );

    const hasUsage = Boolean(
      (result.usage.inputTokens ?? 0) > 0 || (result.usage.outputTokens ?? 0) > 0,
    );
    const actual = tokensToUsd(result.usage, model);
    const costUsd = hasUsage ? actual.totalUsd : estimate.breakdown.totalUsd;

    const completed: GenerationRecord = {
      ...record,
      status: "completed",
      generatedImageUrls: stored.map((item) => item.url),
      usage: result.usage,
      costUsd,
      costInr: costUsd * settings.usdToInr,
      durationMs: result.durationMs,
      warning:
        [
          ...warnings,
          hasUsage
            ? ""
            : "OpenAI did not return token usage, so the stored cost is an estimate.",
        ]
          .filter(Boolean)
          .join(" ") || undefined,
    };
    await saveGeneration(completed);
    return { ok: true, generation: completed };
  } catch (error) {
    const friendly =
      resolvedProvider === "gemini"
        ? describeGeminiError(error)
        : describeOpenAIError(error);
    logError("generate", error);
    await saveGeneration({
      ...record,
      status: "failed",
      error: friendly.message,
      durationMs: 0,
      costUsd: 0,
      costInr: 0,
    });
    return fail(
      friendly.status,
      friendly.message,
      friendly.code,
      record.id,
      friendly.retryAfterSeconds,
    );
  }
}
