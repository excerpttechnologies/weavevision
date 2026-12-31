import { z } from "zod";

export const attributesSchema = z
  .object({
    category: z.string().max(80).optional(),
    primaryColor: z.string().max(120).optional(),
    secondaryColor: z.string().max(120).optional(),
    borderColor: z.string().max(120).optional(),
    borderDesign: z.string().max(300).optional(),
    palluColor: z.string().max(120).optional(),
    palluDesign: z.string().max(300).optional(),
    motifs: z.string().max(300).optional(),
    patternType: z.string().max(200).optional(),
    fabricTexture: z.string().max(200).optional(),
    decorativeDetails: z.string().max(300).optional(),
  })
  .optional();

export const generateSchema = z.object({
  requestId: z.string().min(8).max(120),
  provider: z.enum(["openai", "gemini"]).optional(),
  generationMode: z.enum(["reference", "text"]).optional().default("reference"),
  productImages: z.array(z.string().min(1).max(2048)).max(4).optional().default([]),
  fabricImages: z.array(z.string().min(1).max(2048)).max(2).optional().default([]),
  styleReferenceUrl: z.string().max(2048).optional().default(""),
  templateId: z.string().min(1).max(160),
  category: z.string().min(1).max(40),
  subjectId: z.string().min(1).max(120),
  backgroundId: z.string().min(1).max(60),
  poseId: z.string().min(1).max(60),
  lighting: z.string().min(1).max(60).optional().default("soft-studio"),
  quality: z.enum(["low", "medium", "high"]),
  aspectRatio: z.enum(["portrait", "square", "landscape"]),
  count: z.number().int().min(1).max(4),
  customInstructions: z.string().max(2000).optional().default(""),
  attributes: attributesSchema,
  finalPrompt: z.string().max(12000).optional().default(""),
  outfitType: z.string().max(120).optional().default(""),
  savePromptAsIs: z.boolean().optional().default(false),
}).superRefine((data, context) => {
  if (data.generationMode === "reference" && data.productImages.length === 0) {
    context.addIssue({
      code: "custom",
      path: ["productImages"],
      message: "Upload a product image for reference-image generation.",
    });
  }
});

export const analyzeSchema = z.object({
  imageUrls: z.array(z.string().min(1).max(2048)).min(1).max(3),
  category: z.string().max(40).optional(),
  provider: z.enum(["openai", "gemini"]).optional(),
});

export const importSchema = z.object({
  url: z.string().min(8).max(2048),
});

export const templateCreateSchema = z.object({
  name: z.string().min(2).max(100),
  description: z.string().max(300).optional().default(""),
  instructions: z.string().min(20).max(8000),
  category: z.string().max(40).optional().default("saree"),
  enabled: z.boolean().optional().default(true),
  isDefault: z.boolean().optional().default(false),
});

export const templateUpdateSchema = z.object({
  name: z.string().min(2).max(100).optional(),
  description: z.string().max(300).optional(),
  instructions: z.string().min(20).max(8000).optional(),
  category: z.string().max(40).optional(),
  enabled: z.boolean().optional(),
  isDefault: z.boolean().optional(),
});

export const settingsSchema = z.object({
  dailyLimitUsd: z.number().min(0).max(10000).optional(),
  monthlyLimitUsd: z.number().min(0).max(100000).optional(),
  usdToInr: z.number().min(1).max(1000).optional(),
  defaultTemplateId: z.string().max(160).optional(),
  requireManualReview: z.boolean().optional(),
});

export const modelCreateSchema = z.object({
  name: z.string().min(2).max(80),
  group: z.enum(["Indian Female", "Indian Male", "International", "Mannequins"]),
  description: z.string().max(200).optional().default(""),
  prompt: z.string().min(15).max(1200),
});

export const patchGenerationSchema = z.object({
  saved: z.boolean().optional(),
  reviewed: z.boolean().optional(),
});

export const BULK_MAX_ITEMS = 25;

export const bulkItemSchema = z.object({
  label: z.string().min(1).max(120),
  productImages: z.array(z.string().min(1).max(2048)).min(1).max(4),
  fabricImages: z.array(z.string().min(1).max(2048)).max(2).optional().default([]),
});

export const bulkCreateSchema = z.object({
  requestId: z.string().min(8).max(120),
  provider: z.enum(["openai", "gemini"]).optional(),
  name: z.string().min(2).max(100),
  templateId: z.string().min(1).max(160),
  category: z.string().min(1).max(40),
  subjectId: z.string().min(1).max(120),
  backgroundId: z.string().min(1).max(60),
  poseId: z.string().min(1).max(60),
  lighting: z.string().min(1).max(60).optional().default("soft-studio"),
  quality: z.enum(["low", "medium", "high"]),
  aspectRatio: z.enum(["portrait", "square", "landscape"]),
  count: z.number().int().min(1).max(4).optional().default(1),
  customInstructions: z.string().max(2000).optional().default(""),
  attributes: attributesSchema,
  outfitType: z.string().max(120).optional().default(""),
  styleReferenceUrl: z.string().max(2048).optional().default(""),
  items: z.array(bulkItemSchema).min(1).max(BULK_MAX_ITEMS),
});

export type BulkCreateInput = z.infer<typeof bulkCreateSchema>;
