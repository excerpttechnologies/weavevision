import {
  AI_LABEL_NOTICE,
  BACKGROUNDS,
  GARMENT_CATEGORIES,
  LIGHTING_OPTIONS,
  POSES,
  PRODUCT_FIDELITY_INSTRUCTIONS,
  SUBJECTS,
} from "./options";
import { MODEL_LIBRARY } from "./models";
import type {
  GenerationSettings,
  ModelProfile,
  ProductAttributes,
  TemplateRecord,
} from "./types";

export type BuildPromptInput = {
  template: TemplateRecord;
  settings: GenerationSettings;
  attributes?: ProductAttributes;
  customInstructions?: string;
  finalPrompt?: string;
  styleReferenceSupplied?: boolean;
  subjectReferenceSupplied?: boolean;
  productImageCount?: number;
  outfitType?: string;
  includeAILabel?: boolean;
  subject?: ModelProfile;
};

function attributeLines(attributes?: ProductAttributes): string {
  if (!attributes) return "";
  const labels: [keyof ProductAttributes, string][] = [
    ["primaryColor", "Body colour"],
    ["secondaryColor", "Secondary colour"],
    ["borderColor", "Border colour"],
    ["borderDesign", "Border design"],
    ["palluColor", "Pallu colour"],
    ["palluDesign", "Pallu design"],
    ["motifs", "Motifs"],
    ["patternType", "Pattern type"],
    ["fabricTexture", "Visible fabric texture"],
    ["decorativeDetails", "Decorative details"],
  ];
  const lines = labels
    .filter(([key]) => attributes[key]?.trim())
    .map(([key, label]) => `- ${label}: ${attributes[key]!.trim()}`);
  if (!lines.length) return "";
  return [
    "CONFIRMED PRODUCT ATTRIBUTES — these were extracted from the reference image and MUST be reproduced exactly:",
    ...lines.map((l) => `  ${l}`),
    "Do not alter any of these attributes. If the body colour is listed as 'deep purple', the output must be deep purple.",
  ].join("\n");
}

export function findSubject(
  subjectId: string,
  customModels: ModelProfile[] = [],
): ModelProfile | undefined {
  const custom = customModels.find((model) => model.id === subjectId);
  if (custom) return custom;
  const library = MODEL_LIBRARY.find((model) => model.id === subjectId);
  if (library) return library;
  const base = SUBJECTS.find((subject) => subject.id === subjectId);
  if (!base) return undefined;
  return {
    id: base.id,
    name: base.name,
    group: base.group as ModelProfile["group"],
    description: base.description,
    skinTone: "",
    hair: "",
    body: "",
    prompt: base.prompt,
  };
}

export function findBackground(backgroundId: string) {
  return BACKGROUNDS.find((background) => background.id === backgroundId) ?? BACKGROUNDS[0];
}

export function findPose(poseId: string) {
  return POSES.find((pose) => pose.id === poseId) ?? POSES[0];
}

export function findLighting(lightingId: string) {
  return LIGHTING_OPTIONS.find((lighting) => lighting.id === lightingId) ?? LIGHTING_OPTIONS[0];
}

export function buildPrompt(input: BuildPromptInput): string {
  const {
    template,
    settings,
    attributes,
    customInstructions,
    finalPrompt,
    styleReferenceSupplied,
    subjectReferenceSupplied,
    productImageCount = 1,
    outfitType,
    includeAILabel,
  } = input;

  if (finalPrompt?.trim()) {
    const edited = finalPrompt.trim();
    return edited.includes(PRODUCT_FIDELITY_INSTRUCTIONS)
      ? edited
      : `${edited}\n\nPRODUCT FIDELITY INSTRUCTIONS: ${PRODUCT_FIDELITY_INSTRUCTIONS}`;
  }

  const background = findBackground(settings.backgroundId);
  const pose = findPose(settings.poseId);
  const lighting = findLighting(settings.lighting);
  const category =
    GARMENT_CATEGORIES.find((item) => item.id === settings.category)?.name ??
    settings.category;

  const subject = input.subject ?? findSubject(settings.subjectId);

  const referenceRole =
    productImageCount > 0
      ? [
          `REFERENCE IMAGES: The first ${productImageCount} input image${productImageCount > 1 ? "s" : ""} show the actual product and are the only authoritative source for its design.`,
          styleReferenceSupplied
            ? `The next input image is a STYLE REFERENCE ONLY. Copy only its mannequin appearance, background, camera angle, lighting and composition. Never copy the garment, its colour or its pattern from the style reference. The saree colour, design, border, pallu and motifs must come only from the uploaded product image. If the style reference shows a blue saree, ignore that saree completely.`
            : "",
          subjectReferenceSupplied
            ? `The final input image is a MODEL REFERENCE ONLY and shows ${subject?.name ?? "the selected model"}. Copy only the model's face, hair, skin tone and body build from it, so the person stays consistent. Ignore the clothing, background, pose and lighting in the model reference. Always dress the model in the product garment from the product images. Never copy the garment from the model reference.`
            : "",
        ]
          .filter(Boolean)
          .join(" ")
      : "REFERENCE IMAGES: None. Create the image from the text instructions without assuming an uploaded product or style reference.";

  const categoryInstruction =
    category === "Saree"
      ? "Use accurate traditional Nivi draping, front pleats and the pallu over the left shoulder. Keep the full saree, border and pallu in frame."
      : `Present the ${category.toLowerCase()} as a real, wearable finished garment with accurate construction and natural fabric folds.`;

  const outfitInstruction =
    settings.templateId === "fabric-to-outfit"
      ? productImageCount > 0
        ? `OUTFIT TYPE: ${outfitType?.trim() || "Kurti"}. Use the uploaded fabric as the material for this outfit. The image is an AI design visualization, not an existing product photograph.`
        : `OUTFIT TYPE: ${outfitType?.trim() || "Kurti"}. Create the garment from the text instructions alone as an AI design visualization.`
      : "";

  const backgroundInstruction =
    settings.backgroundId === "custom"
      ? customInstructions?.trim()
        ? `BACKGROUND: Follow this requested background: ${customInstructions.trim()}`
        : "BACKGROUND: a clean, premium neutral studio background."
      : `BACKGROUND: ${background.prompt}.`;

  const baseInstructions =
    productImageCount === 0
      ? `Create a premium, photorealistic fashion catalog image of a ${category.toLowerCase()} based only on the written instructions. Use the selected template's visual direction: ${template.name}. ${template.description}`
      : settings.category !== "saree" && template.category === "saree"
        ? `Create a premium, photorealistic e-commerce product photograph of the uploaded ${category.toLowerCase()}, presented as a professional fashion catalog image.`
        : template.instructions;

  const sections = [
    baseInstructions,
    `PRODUCT CATEGORY: ${category}. ${categoryInstruction}`,
    `SUBJECT: ${subject?.prompt ?? "a full-length female mannequin"}. ${
      settings.subjectId === "product-only"
        ? "Show only the product, with no person and no mannequin."
        : "The subject must not hide the product's border, pallu or key woven details."
    }`,
    backgroundInstruction,
    `POSE AND CAMERA: ${pose.prompt}. Framing: ${settings.aspectRatio}, professional product photography composition.`,
    `LIGHTING: ${lighting.prompt}.`,
    attributeLines(attributes),
    outfitInstruction,
    referenceRole,
    `PRODUCT FIDELITY INSTRUCTIONS: ${PRODUCT_FIDELITY_INSTRUCTIONS}`,
    "Finish as a clean, high-end Indian textile catalog photograph. No watermark, no added text, no logo and no unnecessary accessories.",
    includeAILabel || settings.templateId === "fabric-to-outfit" ? AI_LABEL_NOTICE : "",
    customInstructions?.trim()
      ? `ADDITIONAL USER INSTRUCTIONS: ${customInstructions.trim()}`
      : "",
  ];

  return sections.filter(Boolean).join("\n\n");
}
