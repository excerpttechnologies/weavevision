export type UserRole = "admin" | "user" | "bulk";
export type UserStatus = "active" | "inactive";

export type UserRecord = {
  id: string;
  kind: "user";
  fullName: string;
  email: string;
  username: string;
  passwordHash: string;
  role: UserRole;
  status: UserStatus;
  mustChangePassword: boolean;
  createdAt: string;
  updatedAt: string;
  lastLoginAt?: string;
};

export type PasswordResetToken = {
  id: string;
  kind: "password-reset";
  userId: string;
  token: string;
  expiresAt: string;
  usedAt?: string;
};

export type ProductAttributes = {
  category?: string;
  primaryColor?: string;
  secondaryColor?: string;
  borderColor?: string;
  borderDesign?: string;
  palluColor?: string;
  palluDesign?: string;
  motifs?: string;
  patternType?: string;
  fabricTexture?: string;
  decorativeDetails?: string;
};

export type TokenUsage = {
  inputTokens?: number;
  textInputTokens?: number;
  imageInputTokens?: number;
  outputTokens?: number;
  imageOutputTokens?: number;
  textOutputTokens?: number;
  totalTokens?: number;
};

export type CostBreakdown = {
  textInputUsd: number;
  imageInputUsd: number;
  imageOutputUsd: number;
  textOutputUsd?: number;
  totalUsd: number;
  isEstimate: boolean;
};

export type AiProvider = "openai" | "gemini";

export type GenerationSettings = {
  generationMode?: "reference" | "text";
  provider?: AiProvider;
  category: string;
  templateId: string;
  templateName?: string;
  subjectId: string;
  subjectName?: string;
  backgroundId: string;
  backgroundName?: string;
  poseId: string;
  poseName?: string;
  lighting: string;
  quality: "low" | "medium" | "high" | "xhigh" | "max";
  qualityLabel: "Economy" | "Standard" | "Premium";
  aspectRatio: "portrait" | "square" | "landscape";
  size: string;
  count: number;
};

export type GenerationRecord = {
  id: string;
  kind: "generation";
  userId: string;
  requestId: string;
  status: "generating" | "completed" | "failed";
  provider?: AiProvider;
  originalImageUrl?: string;
  productImages: string[];
  fabricImages: string[];
  styleReferenceUrl?: string;
  subjectReferenceUrl?: string;
  generatedImageUrls: string[];
  templateId: string;
  prompt: string;
  attributes: ProductAttributes;
  erpContext?: ErpPromptContext;
  settings: GenerationSettings;
  model: string;
  visionModel?: string;
  usage: TokenUsage;
  estimatedCostUsd: number;
  costUsd: number;
  costInr: number;
  usdToInr: number;
  durationMs: number;
  saved: boolean;
  reviewed: boolean;
  error?: string;
  warning?: string;
  createdAt: string;
};

export type TemplateRecord = {
  id: string;
  kind: "template";
  name: string;
  description: string;
  instructions: string;
  category: string;
  isSystem: boolean;
  enabled: boolean;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
};

export type CustomModelRecord = {
  id: string;
  kind: "model";
  name: string;
  group: string;
  description: string;
  prompt: string;
  createdAt: string;
};

export type AppSettings = {
  id: string;
  kind: "settings";
  userId: string;
  dailyLimitUsd: number;
  monthlyLimitUsd: number;
  usdToInr: number;
  defaultTemplateId: string;
  requireManualReview: boolean;
  updatedAt: string;
};

export type ModelProfile = {
  id: string;
  name: string;
  group: "Indian Female" | "Indian Male" | "International" | "Mannequins";
  description: string;
  skinTone: string;
  hair: string;
  body: string;
  prompt: string;
  /** Built-in model profiles have a reusable reference image at this URL. */
  referenceImage?: string;
  custom?: boolean;
};

export type BulkItemStatus = "queued" | "processing" | "analyzed" | "completed" | "failed" | "skipped" | "needs_review";

export type CatalogPresentation = "auto" | "saree-draping" | "fabric-photography" | "custom-template";
export type CatalogProcessingMode = "analyze_only" | "analyze_generate";
export type CatalogProductKind = "saree" | "fabric" | "other-textile";
export type CatalogProductStatus = "pending" | "generated" | "analyzed" | "failed" | "needs_review";

/** ERP match outcomes shown in the R2 Image Library and Automation Dashboard. */
export type ErpMatchStatus =
  | "matched"
  | "not_found"
  | "print_description_missing"
  | "conflict"
  | "unavailable"
  | "manual";

/** Read-only snapshot of the Woven Essence ERP barcodeLabel data for one product. */
export type ErpProductSnapshot = {
  barcodeNo: string;
  printDescription: string;
  /** Actual ERP field that supplied the print description (printDescription, description, supplierDescription). */
  printDescriptionField?: string;
  itemCode?: string;
  productName?: string;
  productCategory?: string;
  supplierDescription?: string;
  fabricType?: string;
  colour?: string;
  attributes?: string[];
  referenceCode?: string;
  imageUrls?: string[];
  status?: string;
  source?: string;
  matchedRecords?: number;
  conflictSummary?: string[];
  /** Stable hash of the identity fields so ERP changes can be detected without regenerating. */
  fingerprint?: string;
  fetchedAt?: string;
};

/** ERP identity context passed to the server-side prompt builder. */
export type ErpPromptContext = {
  barcode?: string;
  printDescription?: string;
  productCategory?: string;
  itemCode?: string;
  fabricType?: string;
  attributes?: string[];
  source?: "erp" | "manual" | "ai";
};

export type FidelityCheck = {
  checked: boolean;
  passed: boolean;
  score?: number;
  issues: string[];
  note?: string;
  costUsd?: number;
};

export type BulkItemReviewStatus = "pending" | "approved" | "rejected";
export type BulkItemUploadState = "not_uploaded" | "uploaded" | "removed";

/** One generated output for a product. Versions are never overwritten. */
export type BulkGenerationVersion = {
  id: string;
  version: number;
  generationId: string;
  imageUrls: string[];
  createdAt: string;
  status: "completed" | "superseded" | "failed";
  source: "initial" | "regenerate";
  reason?: string;
  note?: string;
  templateName?: string;
  requestId?: string;
  fidelityCheck?: FidelityCheck;
  /** True when the output completed during an immediate pause and needs review. */
  quarantined?: boolean;
  quarantineReason?: string;
  error?: string;
};

export type BulkItem = {
  id: string;
  index: number;
  label: string;
  productImages: string[];
  fabricImages: string[];
  status: BulkItemStatus;
  generationId?: string;
  error?: string;
  createdAt: string;
  /** R2 source folder name (relative to the images/ prefix) for automation jobs. */
  sourceFolder?: string;
  /** Stable product key inside the source folder, used for skip rules and history. */
  sourceProductKey?: string;
  /** Every R2 object key grouped into this product. Source objects are never modified. */
  sourceImageKeys?: string[];
  /** Short live worker stage label for processing progress. */
  stage?: string;
  /** Barcode extracted from the R2 object key, e.g. 12A1833. */
  barcode?: string;
  erpMatchStatus?: ErpMatchStatus;
  /** Machine-readable status, e.g. ERP_RECORD_NOT_FOUND or PRINT_DESCRIPTION_MISSING. */
  erpMatchCode?: string;
  /** Read-only ERP metadata snapshot associated with this product. */
  erp?: ErpProductSnapshot;
  erpFingerprint?: string;
  generatedErpFingerprint?: string;
  erpSyncedAt?: string;
  /** True when the live ERP record differs from the snapshot used for an earlier generation. */
  erpChanged?: boolean;
  /** Product description entered manually by a reviewer when ERP data is missing. */
  manualDescription?: string;
  reviewRequired?: boolean;
  reviewReason?: string;
  /** Vision analysis of the product, filled by the automation worker. */
  analysis?: ProductAttributes;
  productKind?: CatalogProductKind;
  selectedTemplateId?: string;
  selectedTemplateName?: string;
  prompt?: string;
  fidelityCheck?: FidelityCheck;
  /** Generated catalog image URL (stored separately from the original R2 source). */
  generatedImageUrl?: string;
  /** Folder-wise output key prefix, e.g. outputs/6A. */
  outputPrefix?: string;
  /** Internal generation history for this product (original sources are never stored here). */
  versions?: BulkGenerationVersion[];
  activeVersionId?: string;
  reviewStatus?: BulkItemReviewStatus;
  rejectionReason?: string;
  rejectionNote?: string;
  rejectedAt?: string;
  approvedVersionId?: string;
  approvedImageUrl?: string;
  approvedImageUrls?: string[];
  approvedAt?: string;
  uploadState?: BulkItemUploadState;
  uploadedUrl?: string;
  uploadedUrls?: string[];
  uploadedKey?: string;
  uploadedKeys?: string[];
  uploadedAt?: string;
  uploadFlagged?: boolean;
  uploadFlagReason?: string;
  uploadRemovedAt?: string;
  regenerateRequested?: boolean;
  regenerateReason?: string;
  regenerateRequestedAt?: string;
  retryCount?: number;
  lastRegenerationError?: string;
  /** Actual or estimated cost accumulated for this product (analysis + generation + fidelity). */
  costUsd?: number;
};

export type BulkJobStatus =
  | "queued"
  | "processing"
  | "pause_requested"
  | "paused"
  | "resuming"
  | "cancelling"
  | "cancelled"
  | "completed"
  | "completed_with_errors"
  | "failed";

export type BulkStopMode = "after_current" | "immediate";
export type BulkUploadMode = "auto" | "manual";

export type BulkJobControl = {
  stopMode?: BulkStopMode;
  stopRequested?: boolean;
  stopRequestedAt?: string;
  cancelRequested?: boolean;
  cancelRequestedAt?: string;
  deleteCompletedOnCancel?: boolean;
  pausedAt?: string;
  pausedReason?: string;
  resumedAt?: string;
  cancelledAt?: string;
};

/** Ownership lease so two workers never process the same product. */
export type BulkJobLease = {
  owner: string;
  heartbeatAt: string;
  expiresAt: string;
};

export type BulkJobInput = {
  provider: AiProvider;
  templateId: string;
  category: string;
  subjectId: string;
  backgroundId: string;
  poseId: string;
  lighting: string;
  quality: "low" | "medium" | "high";
  aspectRatio: "portrait" | "square" | "landscape";
  count: number;
  customInstructions: string;
  attributes: ProductAttributes;
  outfitType: string;
  styleReferenceUrl: string;
};

export type BulkExcelImportMeta = {
  fileName: string;
  sheetName?: string;
  columnLabel?: string;
  totalExcelRows: number;
  uniqueBarcodes: number;
  duplicateRowCount: number;
};

export type BulkAutomationConfig = {
  source: "r2" | "excel";
  folders: string[];
  presentation: CatalogPresentation;
  productLimit: number | "all";
  processingMode: CatalogProcessingMode;
  skipGenerated: boolean;
  maxBudgetUsd: number;
  totalSourceImages: number;
  /** Products planned per selected folder after skip rules and the product limit. */
  folderProducts: Record<string, number>;
  /** Explicit user approval to use AI-only classification when ERP data is missing. */
  allowMissingErpFallback?: boolean;
  /** Custom template chosen when presentation is "custom-template". */
  templateId?: string;
  /** Optional model/mannequin override selected in the Excel job configuration. */
  subjectId?: string;
  /** Optional background override selected in the Excel job configuration. */
  backgroundId?: string;
  /** Number of generated images per barcode (default 1). */
  imagesPerBarcode?: number;
  /** Excel import metadata for Excel barcode jobs. */
  excelImport?: BulkExcelImportMeta;
  /** Parent batch id so large Excel imports run as bounded child jobs. */
  batchId?: string;
  batchIndex?: number;
  batchCount?: number;
  batchRequestId?: string;
  batchName?: string;
};

export type BulkJobRecord = {
  id: string;
  kind: "bulk-job";
  userId: string;
  requestId: string;
  name: string;
  status: BulkJobStatus;
  templateId: string;
  templateName: string;
  settings: GenerationSettings;
  input: BulkJobInput;
  model: string;
  items: BulkItem[];
  totalItems: number;
  completedItems: number;
  failedItems: number;
  skippedItems?: number;
  needsReviewItems?: number;
  usage: TokenUsage;
  estimatedCostUsd: number;
  costUsd: number;
  costInr: number;
  usdToInr: number;
  error?: string;
  automation?: BulkAutomationConfig;
  control?: BulkJobControl;
  uploadMode?: BulkUploadMode;
  lease?: BulkJobLease;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  finishedAt?: string;
};

/** Per-product history for R2 catalog automation, used for folder stats and skip rules. */
export type CatalogProductRecord = {
  id: string;
  kind: "catalog-product";
  userId: string;
  folder: string;
  productKey: string;
  label: string;
  imageKeys: string[];
  status: CatalogProductStatus;
  jobId?: string;
  generationId?: string;
  templateId?: string;
  productKind?: CatalogProductKind;
  outputPrefix?: string;
  error?: string;
  barcode?: string;
  erpMatchStatus?: ErpMatchStatus;
  erpMatchCode?: string;
  erp?: ErpProductSnapshot;
  erpFingerprint?: string;
  generatedErpFingerprint?: string;
  erpSyncedAt?: string;
  erpChanged?: boolean;
  manualDescription?: string;
  analysis?: ProductAttributes;
  selectedTemplateName?: string;
  prompt?: string;
  generatedImageUrl?: string;
  fidelityCheck?: FidelityCheck;
  reviewReason?: string;
  updatedAt: string;
};

export type BackgroundOption = {
  id: string;
  name: string;
  prompt: string;
  swatch: string;
};

export type PoseOption = {
  id: string;
  name: string;
  prompt: string;
  icon: string;
};

export type AnalyzeResult = {
  attributes: ProductAttributes;
  usage?: TokenUsage;
  costUsd?: number;
  isEstimate?: boolean;
};
