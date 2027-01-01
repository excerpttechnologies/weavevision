export type UserRole = "admin" | "user";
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

export type BulkItemStatus = "queued" | "processing" | "completed" | "failed";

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
};

export type BulkJobStatus =
  | "queued"
  | "processing"
  | "completed"
  | "completed_with_errors"
  | "failed";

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
  usage: TokenUsage;
  estimatedCostUsd: number;
  costUsd: number;
  costInr: number;
  usdToInr: number;
  error?: string;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  finishedAt?: string;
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
