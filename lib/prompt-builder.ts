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
  ErpPromptContext,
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
  /** ERP / manual product identity used as generation context (never rendered in the image). */
  erp?: ErpPromptContext;
};

/** Category ids that describe loose fabric or a draped textile rather than a stitched garment. */
const FABRIC_CATEGORY_IDS = new Set(["raw-fabric", "dupatta"]);

/** ERP identity block used as generation context. ERP defines WHAT the product is, images define HOW it looks. */
function erpIdentitySection(erp?: ErpPromptContext): string {
  if (!erp) return "";
  const lines: string[] = [];
  if (erp.barcode) lines.push(`- Barcode: ${erp.barcode}`);
  if (erp.printDescription) lines.push(`- ERP Print Description: ${erp.printDescription}`);
  if (erp.productCategory) lines.push(`- Product Category: ${erp.productCategory}`);
  if (erp.itemCode) lines.push(`- Item Code: ${erp.itemCode}`);
  if (erp.fabricType) lines.push(`- Fabric Type: ${erp.fabricType}`);
  if (erp.attributes?.length) lines.push(`- ERP attributes: ${erp.attributes.join("; ")}`);
  if (!lines.length) return "";
  const identity = erp.printDescription
    ? `The ERP identifies this product as ${erp.printDescription}.`
    : erp.source === "manual"
      ? "Use the manually approved product description above to understand what this product is."
      : erp.source === "ai"
        ? "No ERP product description is available; rely on the reference photographs for product identity and visible details."
        : "Use the supplied product metadata only to understand what this product is.";
  return [
    "ERP PRODUCT IDENTITY — generation context only, never render this text or any label inside the image:",
    ...lines,
    identity,
    "ERP information defines what the product is; the reference photographs define how it visibly looks. Never invent or alter visible details.",
  ].join("\n");
}

const NEGATIVE_INSTRUCTIONS =
  "NEGATIVE INSTRUCTIONS: Do not redesign the product, invent motifs, change colours, add embroidery or introduce additional borders. " +
  "Do not add, remove or move zari work, prints, embroidery or patterns that are not clearly present in the reference photographs. " +
  "Do not turn loose fabric into a stitched garment or vice versa. " +
  "Do not render any text, captions, labels, watermarks, logos, numbers or barcodes inside the image.";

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
    erp,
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
      : settings.category === "dupatta"
        ? "Present the dupatta as an elegant flowing textile with graceful soft folds, keeping the full fabric, border and woven details visible."
        : FABRIC_CATEGORY_IDS.has(settings.category)
          ? "Present this as premium textile fabric photography: arrange the cloth in elegant natural folds or a clean flat arrangement that shows the complete weave, border and pattern. Do not turn loose fabric into a stitched garment and do not add a mannequin or model."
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
    erpIdentitySection(erp),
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
    NEGATIVE_INSTRUCTIONS,
    "Finish as a clean, high-end Indian textile catalog photograph. No watermark, no added text, no logo and no unnecessary accessories.",
    includeAILabel || settings.templateId === "fabric-to-outfit" ? AI_LABEL_NOTICE : "",
    customInstructions?.trim()
      ? `ADDITIONAL USER INSTRUCTIONS: ${customInstructions.trim()}`
      : "",
  ];

  return sections.filter(Boolean).join("\n\n");
}
