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

export const erpContextSchema = z.object({
  barcode: z.string().max(80).optional(),
  printDescription: z.string().max(300).optional(),
  productCategory: z.string().max(120).optional(),
  itemCode: z.string().max(80).optional(),
  fabricType: z.string().max(160).optional(),
  attributes: z.array(z.string().max(160)).max(20).optional(),
  source: z.enum(["erp", "manual", "ai"]).optional(),
});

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
  erpContext: erpContextSchema.optional(),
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
  uploadMode: z.enum(["auto", "manual"]).optional(),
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

export const bulkAutomationCreateSchema = z.object({
  requestId: z.string().min(8).max(120),
  provider: z.enum(["openai", "gemini"]).optional(),
  name: z.string().min(2).max(100),
  uploadMode: z.enum(["auto", "manual"]).optional(),
  folders: z.array(z.string().min(1).max(120)).min(1).max(100),
  presentation: z.enum(["auto", "saree-draping", "fabric-photography"]),
  productLimit: z.union([z.literal("all"), z.number().int().min(1).max(5000)]),
  quality: z.enum(["low", "medium", "high"]),
  processingMode: z.enum(["analyze_only", "analyze_generate"]),
  skipGenerated: z.boolean().optional().default(true),
  maxBudgetUsd: z.number().min(0).max(100000).optional().default(5),
  /** Explicit user approval to continue with AI-only classification when ERP data is missing. */
  allowMissingErpFallback: z.boolean().optional().default(false),
});

export type BulkAutomationCreateInput = z.infer<typeof bulkAutomationCreateSchema>;

/** Create a bounded child batch of barcode automation jobs from an Excel import. */
export const bulkExcelJobCreateSchema = z.object({
  requestId: z.string().min(8).max(120),
  provider: z.enum(["openai", "gemini"]).optional(),
  name: z.string().min(2).max(100),
  barcodes: z.array(z.string().min(1).max(80)).min(1).max(5000),
  excelImport: z.object({
    fileName: z.string().min(1).max(200),
    sheetName: z.string().max(120).optional(),
    columnLabel: z.string().max(160).optional(),
    totalExcelRows: z.number().int().min(0).max(100000).optional().default(0),
    uniqueBarcodes: z.number().int().min(0).max(100000).optional().default(0),
    duplicateRowCount: z.number().int().min(0).max(100000).optional().default(0),
  }),
  presentation: z.enum(["auto", "saree-draping", "fabric-photography", "custom-template"]),
  templateId: z.string().min(1).max(160).optional(),
  subjectId: z.string().min(1).max(120).optional(),
  backgroundId: z.string().min(1).max(60).optional(),
  quality: z.enum(["low", "medium", "high"]),
  aspectRatio: z.enum(["portrait", "square", "landscape"]),
  imagesPerBarcode: z.number().int().min(1).max(4).optional().default(1),
  processingMode: z.enum(["analyze_only", "analyze_generate"]),
  skipGenerated: z.boolean().optional().default(true),
  maxBudgetUsd: z.number().min(0).max(100000).optional().default(5),
  /** Explicit user approval to continue with AI-only classification when ERP data is missing. */
  allowMissingErpFallback: z.boolean().optional().default(false),
  /** Explicit confirmation that paid AI image generation may start. */
  confirmPaidGeneration: z.boolean().optional().default(false),
});

export type BulkExcelJobCreateInput = z.infer<typeof bulkExcelJobCreateSchema>;

export const bulkManualDescriptionSchema = z.object({
  itemId: z.string().min(1).max(160),
  manualDescription: z.string().max(300).optional().default(""),
});

export const erpSyncSchema = z.object({
  folders: z.array(z.string().min(1).max(120)).max(100).optional(),
});

/** STOP / RESUME / CANCEL BATCH / upload-mode controls for a running bulk job. */
export const bulkJobControlSchema = z.object({
  action: z.enum(["stop", "resume", "cancel", "upload_mode"]),
  mode: z.enum(["after_current", "immediate"]).optional(),
  confirm: z.boolean().optional().default(false),
  deleteCompleted: z.boolean().optional().default(false),
  uploadMode: z.enum(["auto", "manual"]).optional(),
});

export const bulkRejectionReasonValues = [
  "incorrect_fabric_type",
  "wrong_colour",
  "incorrect_texture",
  "design_or_motif_changed",
  "incorrect_saree_draping",
  "poor_image_quality",
  "other",
] as const;

/** APPROVE / REJECT / REGENERATE / REMOVE FROM CLOUDFLARE for one generated image. */
export const bulkJobReviewSchema = z.object({
  action: z.enum(["approve", "reject", "regenerate", "remove_upload", "retry"]),
  itemId: z.string().min(1).max(160),
  versionId: z.string().max(160).optional(),
  reason: z.enum(bulkRejectionReasonValues).optional(),
  note: z.string().max(500).optional(),
});

/** Manual upload of approved images only. */
export const bulkJobUploadSchema = z.object({
  itemIds: z.array(z.string().min(1).max(160)).max(5000).optional(),
});
