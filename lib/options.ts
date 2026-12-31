import type { BackgroundOption, PoseOption, ProductAttributes } from "./types";

export const DEFAULT_STYLE_REFERENCE_URL =
  "https://5.imimg.com/data5/SELLER/Default/2024/3/397890291/IN/LK/ZB/98782243/8-1000x1000.jpeg";

export const PRODUCT_FIDELITY_INSTRUCTIONS =
  "CRITICAL — EXACT PRODUCT REPRODUCTION: The uploaded reference image is the ONLY authoritative source for this product. " +
  "You MUST reproduce the exact body colour (do not change it under any circumstances), " +
  "exact motif shape, motif size, motif spacing, motif colour, " +
  "exact border width, border colour, border pattern, " +
  "exact weave texture and any zari/embroidery details visible in the reference. " +
  "Change ONLY: drape style, mannequin or model, background, camera angle, lighting. " +
  "Do NOT: add new embroidery, change any colour, add florals, change border style, invent patterns not in the reference, " +
  "or copy any garment from a style reference or model reference image. " +
  "If the reference shows a purple saree with gold motifs, the output MUST show a purple saree with the same gold motifs. " +
  "Failure to match the reference is unacceptable.";

export const AI_LABEL_NOTICE =
  "AI-generated visualization. A human must review this image before it is used as an actual e-commerce product photograph.";

export const GARMENT_CATEGORIES = [
  { id: "saree", name: "Saree", templateCategory: "saree" },
  { id: "kurti", name: "Kurti", templateCategory: "garment" },
  { id: "lehenga", name: "Lehenga", templateCategory: "garment" },
  { id: "blouse", name: "Blouse", templateCategory: "garment" },
  { id: "salwar-suit", name: "Salwar suit", templateCategory: "garment" },
  { id: "dupatta", name: "Dupatta", templateCategory: "fabric" },
  { id: "gown", name: "Gown", templateCategory: "garment" },
  { id: "dress", name: "Dress", templateCategory: "garment" },
  { id: "shirt", name: "Shirt", templateCategory: "garment" },
  { id: "tshirt", name: "T-shirt", templateCategory: "garment" },
  { id: "trousers", name: "Trousers", templateCategory: "garment" },
  { id: "raw-fabric", name: "Raw fabric", templateCategory: "fabric" },
] as const;

export const SUBJECTS = [
  {
    id: "black-mannequin",
    name: "Black mannequin",
    group: "Mannequins",
    description: "Glossy black full-length female mannequin.",
    prompt:
      "a glossy black full-length female mannequin with a smooth seamless finish, no face features, standing upright",
  },
  {
    id: "white-mannequin",
    name: "White mannequin",
    group: "Mannequins",
    description: "Elegant ivory white full-length female mannequin.",
    prompt:
      "an elegant ivory white full-length female mannequin with a matte smooth finish, no face features, standing upright",
  },
  {
    id: "indian-model",
    name: "Indian female model",
    group: "Indian Female",
    description: "Adult Indian female fashion model.",
    prompt:
      "an adult Indian female fashion model with warm medium-brown skin, natural makeup and an elegant posture",
  },
  {
    id: "product-only",
    name: "Product only",
    group: "Products",
    description: "Show only the garment, no model or mannequin.",
    prompt:
      "the garment presented on its own with no person and no mannequin, held in a natural professional product display",
  },
] as const;

export const BACKGROUNDS: BackgroundOption[] = [
  {
    id: "floral-showroom",
    name: "Floral boutique showroom",
    prompt:
      "a light grey architectural wall with a large decorative arch, a circular floral arrangement of cream roses and green foliage, decorative plants on both sides and a clean white floor, premium boutique showroom",
    swatch: "linear-gradient(135deg,#e8e3da,#cfc7b8 45%,#8a9a82)",
  },
  {
    id: "white-studio",
    name: "White studio",
    prompt: "a seamless pure white studio background with a soft floor shadow",
    swatch: "linear-gradient(135deg,#ffffff,#f3f1ec)",
  },
  {
    id: "grey-studio",
    name: "Grey studio",
    prompt: "a seamless light grey studio background with a gentle gradient",
    swatch: "linear-gradient(135deg,#d9d9d6,#b9b8b3)",
  },
  {
    id: "ivory-studio",
    name: "Ivory studio",
    prompt: "a minimal ivory studio background with warm soft light",
    swatch: "linear-gradient(135deg,#fbf6ec,#e7dcc6)",
  },
  {
    id: "luxury-showroom",
    name: "Luxury boutique",
    prompt:
      "a luxury boutique interior with warm marble floors, brass accents, soft recessed lighting and an elegant display arch",
    swatch: "linear-gradient(135deg,#3b332b,#8a7255 60%,#c9b48c)",
  },
  {
    id: "palace",
    name: "Traditional Indian palace",
    prompt:
      "a traditional Indian palace-inspired interior with carved sandstone arches, jali screens and warm natural light",
    swatch: "linear-gradient(135deg,#b58a5e,#e3c9a4 50%,#7d5a3c)",
  },
  {
    id: "wedding-venue",
    name: "Wedding venue",
    prompt:
      "an elegant Indian wedding venue with soft cream drapes, a floral mandap and warm celebratory lighting",
    swatch: "linear-gradient(135deg,#f0dfd4,#d9a6a1 55%,#9c6d64)",
  },
  {
    id: "garden",
    name: "Outdoor garden",
    prompt:
      "a lush outdoor garden with soft natural daylight, green foliage and a blurred stone pathway",
    swatch: "linear-gradient(135deg,#c8d3b4,#7f9668 55%,#4d6140)",
  },
  {
    id: "modern-architecture",
    name: "Modern architecture",
    prompt:
      "a modern architectural setting with clean concrete planes, tall openings and soft daylight",
    swatch: "linear-gradient(135deg,#e4e2de,#a7a6a2 60%,#6f6f6c)",
  },
  {
    id: "beige-minimal",
    name: "Minimal beige studio",
    prompt: "a minimal warm beige studio background with a subtle curved wall",
    swatch: "linear-gradient(135deg,#f3e9d9,#dccbb2 60%,#c2ad8d)",
  },
  {
    id: "custom",
    name: "Custom background",
    prompt: "a custom background",
    swatch: "linear-gradient(135deg,#e6e2ff,#b6c7ff 50%,#f4d7e8)",
  },
];

export const POSES: PoseOption[] = [
  {
    id: "full-length-front",
    name: "Full-length front",
    prompt:
      "full-length straight front view, entire garment visible from shoulder to floor including the bottom border, front pleats and complete pallu",
    icon: "front",
  },
  {
    id: "full-length-back",
    name: "Back view",
    prompt:
      "full-length back view, showing the pallu, rear draping, fabric flow and border clearly",
    icon: "back",
  },
  {
    id: "side-view",
    name: "Side view",
    prompt: "full-length side profile view with the drape and fall clearly visible",
    icon: "side",
  },
  {
    id: "three-quarter",
    name: "Three-quarter view",
    prompt:
      "three-quarter view, full length, turning slightly to show the pallu and border at the same time",
    icon: "three-quarter",
  },
  {
    id: "walking",
    name: "Walking pose",
    prompt:
      "an elegant walking pose, full length, fabric moving naturally with the step",
    icon: "walking",
  },
  {
    id: "sitting",
    name: "Sitting pose",
    prompt: "an elegant seated pose that still shows the drape and border",
    icon: "sitting",
  },
  {
    id: "traditional-standing",
    name: "Traditional standing",
    prompt:
      "a traditional standing pose with hands relaxed, full length, natural drape",
    icon: "standing",
  },
  {
    id: "pallu-display",
    name: "Pallu display",
    prompt:
      "a pose that presents the pallu clearly over the shoulder, with the pallu fully visible",
    icon: "pallu",
  },
  {
    id: "fabric-close-up",
    name: "Fabric close-up",
    prompt:
      "a close-up composition of the fabric, border and motifs, with the garment filling the frame",
    icon: "closeup",
  },
  {
    id: "editorial",
    name: "Editorial fashion pose",
    prompt:
      "a refined editorial fashion pose, full length, with intentional composition and elegant posture",
    icon: "editorial",
  },
];

export const LIGHTING_OPTIONS = [
  {
    id: "soft-studio",
    name: "Soft diffused studio",
    prompt: "soft, diffused professional studio lighting with gentle shadows",
  },
  {
    id: "directional",
    name: "Directional detail light",
    prompt:
      "soft directional studio lighting that highlights fabric texture and zari detail",
  },
  {
    id: "natural",
    name: "Natural daylight",
    prompt: "natural, warm daylight with soft realistic shadows",
  },
  {
    id: "editorial",
    name: "Editorial contrast",
    prompt:
      "controlled editorial lighting with soft contrast and a premium photographic finish",
  },
];

export const QUALITY_OPTIONS = [
  { id: "low", label: "Economy", prompt: "low" },
  { id: "medium", label: "Standard", prompt: "medium" },
  { id: "high", label: "Premium", prompt: "high" },
] as const;

export const ASPECT_OPTIONS = [
  { id: "portrait", label: "Portrait", size: "1024x1536", note: "2:3" },
  { id: "square", label: "Square", size: "1024x1024", note: "1:1" },
  { id: "landscape", label: "Landscape", size: "1536x1024", note: "3:2" },
] as const;

export const ATTRIBUTE_FIELDS: {
  key: keyof ProductAttributes;
  label: string;
  placeholder: string;
}[] = [
  { key: "primaryColor", label: "Body colour", placeholder: "Deep red" },
  { key: "secondaryColor", label: "Secondary colour", placeholder: "Gold" },
  { key: "borderColor", label: "Border colour", placeholder: "Dark navy blue" },
  {
    key: "borderDesign",
    label: "Border design",
    placeholder: "Large red and gold woven floral motifs",
  },
  { key: "palluColor", label: "Pallu colour", placeholder: "Dark navy blue" },
  {
    key: "palluDesign",
    label: "Pallu design",
    placeholder: "Fine golden stripes with tassels",
  },
  { key: "motifs", label: "Motifs", placeholder: "Floral buti motifs" },
  { key: "patternType", label: "Pattern type", placeholder: "Woven floral" },
  {
    key: "fabricTexture",
    label: "Fabric texture",
    placeholder: "Smooth woven silk appearance",
  },
  {
    key: "decorativeDetails",
    label: "Decorative details",
    placeholder: "Zari border, tassels on pallu",
  },
];

export const FASHION_TOOLS = [
  {
    id: "ai-fashion-model",
    name: "AI Fashion Model",
    description: "Put a garment on a photorealistic Indian or international model.",
    templateId: "saree-indian-model",
    icon: "user-round",
    accent: "from-rose-100 to-amber-50",
  },
  {
    id: "ai-mannequin",
    name: "AI Mannequin",
    description: "Create clean full-length mannequin catalog shots.",
    templateId: "saree-black-mannequin",
    icon: "person-standing",
    accent: "from-neutral-200 to-stone-50",
  },
  {
    id: "virtual-try-on",
    name: "AI Virtual Try-On",
    description: "Preview the exact saree on a model with traditional draping.",
    templateId: "saree-indian-model",
    icon: "sparkles",
    accent: "from-violet-100 to-rose-50",
  },
  {
    id: "background-changer",
    name: "AI Background Changer",
    description: "Keep the product, change the showroom or studio.",
    templateId: "saree-black-mannequin",
    icon: "image",
    accent: "from-emerald-100 to-lime-50",
  },
  {
    id: "pose-generator",
    name: "AI Pose Generator",
    description: "Generate front, back, side and editorial poses.",
    templateId: "saree-front-view",
    icon: "move",
    accent: "from-sky-100 to-indigo-50",
  },
  {
    id: "model-swap",
    name: "AI Model Swap",
    description: "Reuse a look with a different model or mannequin.",
    templateId: "saree-indian-model",
    icon: "repeat",
    accent: "from-amber-100 to-orange-50",
  },
  {
    id: "ghost-mannequin",
    name: "Ghost Mannequin",
    description: "Clean invisible-mannequin presentation for apparel.",
    templateId: "saree-white-mannequin",
    icon: "shirt",
    accent: "from-stone-200 to-white",
  },
  {
    id: "fabric-to-fashion",
    name: "Fabric to Fashion",
    description: "Turn fabric into a designer outfit visualization.",
    templateId: "fabric-to-outfit",
    icon: "scissors",
    accent: "from-fuchsia-100 to-pink-50",
  },
  {
    id: "product-photography",
    name: "Product Photography",
    description: "Premium catalog and flat-lay product photos.",
    templateId: "premium-flat-lay",
    icon: "camera",
    accent: "from-cyan-100 to-blue-50",
  },
  {
    id: "image-enhancement",
    name: "Image Enhancement",
    description: "Detail-focused pallu and border close-ups.",
    templateId: "pallu-detail",
    icon: "wand-sparkles",
    accent: "from-yellow-100 to-amber-50",
  },
  {
    id: "bulk-catalog",
    name: "Bulk Catalog",
    description: "Queue many products with one set of settings.",
    templateId: "saree-black-mannequin",
    icon: "layers",
    accent: "from-slate-200 to-zinc-50",
  },
];

export const DEFAULT_ATTRIBUTES: ProductAttributes = {
  category: "saree",
  primaryColor: "",
  secondaryColor: "",
  borderColor: "",
  borderDesign: "",
  palluColor: "",
  palluDesign: "",
  motifs: "",
  patternType: "",
  fabricTexture: "",
  decorativeDetails: "",
};
