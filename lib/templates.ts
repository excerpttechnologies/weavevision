import type { TemplateRecord } from "./types";

const now = "2026-01-01T00:00:00.000Z";

type SeedTemplate = Omit<
  TemplateRecord,
  "kind" | "isSystem" | "enabled" | "createdAt" | "updatedAt" | "isDefault"
> & {
  isDefault?: boolean;
};

export const DEFAULT_TEMPLATES: SeedTemplate[] = [
  {
    id: "saree-black-mannequin",
    name: "Saree to Black Mannequin",
    description:
      "The default premium e-commerce look: glossy black mannequin, floral boutique showroom.",
    category: "saree",
    isDefault: true,
    instructions:
      "Convert the uploaded saree photograph into a premium, photorealistic e-commerce product photograph featuring a glossy black female mannequin wearing the exact saree from the uploaded reference image. Drape the saree naturally in a traditional Indian Nivi style, with realistic front pleats and the pallu elegantly placed over the left shoulder. Preserve the original saree's body colour, border colour, woven motifs, embroidery, fabric texture, pallu design, zari work, pattern scale and decorative elements. Use a full-length black mannequin standing in an elegant boutique showroom. The background should feature a light grey architectural wall, a large decorative arch, a circular floral arrangement with cream roses and green foliage, decorative plants on both sides and a clean white floor. Use soft, diffused professional studio lighting. Capture the entire saree from shoulder to floor, including the bottom border, front pleats and complete visible pallu. The saree must remain the primary focus. Do not copy the saree design from the background or style reference. Use the uploaded product image as the only authoritative reference for the actual saree. Produce a realistic, high-end Indian textile catalog photograph. No watermark, text, logo or unnecessary accessories.",
  },
  {
    id: "saree-white-mannequin",
    name: "Saree on White Mannequin",
    description: "Minimal ivory studio with an elegant white mannequin.",
    category: "saree",
    instructions:
      "Transform the uploaded saree into a professional full-length product photograph on an elegant white female mannequin. Preserve the exact original saree colours, patterns, borders, pallu and fabric characteristics. Use realistic traditional draping, a minimal ivory studio background, soft lighting and natural fabric shadows. Display the complete saree clearly without cropping. Do not introduce new embroidery, motifs or decorative elements.",
  },
  {
    id: "saree-indian-model",
    name: "Saree on Indian Fashion Model",
    description: "Photorealistic full-length catalog shot on an Indian model.",
    category: "saree",
    instructions:
      "Create a photorealistic full-length fashion catalog photograph of an adult Indian female fashion model wearing the exact saree shown in the uploaded product reference. Use natural traditional saree draping, realistic fabric folds and elegant posture. Preserve the original body colour, border, pallu, motifs, texture and zari work. Use a simple matching blouse, minimal traditional jewellery and natural makeup. Use a premium neutral studio background with soft professional lighting. The model must not obscure the saree border or pallu. Do not redesign or replace the original saree.",
  },
  {
    id: "luxury-traditional-photoshoot",
    name: "Luxury Traditional Photoshoot",
    description: "Warm palace-inspired editorial campaign photography.",
    category: "saree",
    instructions:
      "Create a luxury Indian fashion campaign photograph using the uploaded saree. Show an adult Indian fashion model wearing the original saree in an elegant traditional palace-inspired interior. Use warm architectural elements, natural lighting and premium editorial photography. Preserve all original product characteristics. Do not add new patterns or embellishments to the saree.",
  },
  {
    id: "saree-front-view",
    name: "Saree Front View",
    description: "Straight-on full-length catalog view that shows every section.",
    category: "saree",
    instructions:
      "Generate a full-length straight front-view catalog photograph of the uploaded saree draped on a mannequin. Clearly display the saree body, front pleats, bottom border and shoulder pallu. Use a clean neutral background and consistent studio lighting. Maintain accurate product colours and patterns.",
  },
  {
    id: "saree-back-view",
    name: "Saree Back View",
    description: "Rear view that highlights the pallu and fabric flow.",
    category: "saree",
    instructions:
      "Generate a full-length back-view photograph of the same saree worn by a mannequin or adult fashion model. Highlight the pallu, rear draping, fabric flow and border. Use the same background, lighting and styling as the front-view reference when supplied. Preserve the visible product design. Do not invent detailed patterns for areas that are not visible in the uploaded reference.",
  },
  {
    id: "pallu-detail",
    name: "Pallu Detail",
    description: "Close-up of the pallu, zari stripes, motifs and tassels.",
    category: "detail",
    instructions:
      "Create a professional close-up photograph highlighting the original saree pallu. Preserve the original weaving, zari stripes, motifs, tassels, colours and texture. Use soft directional studio lighting to highlight fabric details. Do not introduce new patterns or change the fabric structure.",
  },
  {
    id: "border-macro",
    name: "Border and Fabric Close-Up",
    description: "Macro textile shot of the border, motif scale and threadwork.",
    category: "detail",
    instructions:
      "Create a high-resolution macro-style textile product photograph focusing on the original saree border and woven motifs. Preserve the actual threadwork, motif placement, pattern scale, colour and fabric texture. Use realistic lighting and natural textile folds. Do not exaggerate embroidery or introduce artificial decorations.",
  },
  {
    id: "premium-flat-lay",
    name: "Premium Flat Lay",
    description: "Neatly arranged top-down product photograph.",
    category: "product",
    instructions:
      "Convert the uploaded saree into a professionally arranged flat-lay product photograph. Arrange the saree neatly so that the body, border and pallu are visible. Use a clean premium studio surface, soft shadows and colour-accurate lighting. Preserve the original product design.",
  },
  {
    id: "fabric-to-outfit",
    name: "Fabric to Designer Outfit",
    description: "Use the fabric as material for a realistic designer garment.",
    category: "fabric",
    instructions:
      "Use the uploaded fabric as the material reference for a realistic designer garment. Create realistic garment construction and natural fabric draping. Preserve the original fabric colours, motifs, texture and pattern scale. Do not introduce unrelated fabric patterns. The result is an AI design visualization, not a photograph of an existing finished garment.",
  },
];

export function seedTemplateRecords(): TemplateRecord[] {
  return DEFAULT_TEMPLATES.map((template) => ({
    ...template,
    kind: "template",
    isSystem: true,
    enabled: true,
    isDefault: Boolean(template.isDefault),
    createdAt: now,
    updatedAt: now,
  }));
}

export function findDefaultTemplateId(templates: TemplateRecord[]): string {
  return (
    templates.find((template) => template.isDefault && template.enabled)?.id ??
    templates.find((template) => template.enabled)?.id ??
    "saree-black-mannequin"
  );
}
