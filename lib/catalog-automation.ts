import { GARMENT_CATEGORIES } from "./options";
import type {
  CatalogPresentation,
  CatalogProcessingMode,
  CatalogProductKind,
  CatalogProductStatus,
  ErpMatchStatus,
  ErpProductSnapshot,
  ProductAttributes,
  TemplateRecord,
} from "./types";

export const CATALOG_R2_PREFIX = "images/";

/** Machine-readable ERP match codes persisted with catalog products. */
export const ERP_MATCH_CODES = {
  matched: "ERP_MATCHED",
  not_found: "ERP_RECORD_NOT_FOUND",
  print_description_missing: "PRINT_DESCRIPTION_MISSING",
  conflict: "ERP_DUPLICATE_CONFLICT",
  unavailable: "ERP_UNAVAILABLE",
  manual: "MANUAL_DESCRIPTION",
} as const;

export const ERP_MATCH_STATUS_LABELS: Record<ErpMatchStatus, string> = {
  matched: "ERP matched",
  not_found: "ERP record not found",
  print_description_missing: "Print description missing",
  conflict: "ERP conflict — review",
  unavailable: "ERP unavailable",
  manual: "Manual description",
};

export const ERP_MATCH_BADGE_VARIANT: Record<
  ErpMatchStatus,
  "default" | "accent" | "success" | "warning" | "danger"
> = {
  matched: "success",
  not_found: "warning",
  print_description_missing: "warning",
  conflict: "danger",
  unavailable: "danger",
  manual: "accent",
};

export const CATALOG_PRODUCT_KIND_LABELS: Record<CatalogProductKind, string> = {
  saree: "Saree",
  fabric: "Fabric",
  "other-textile": "Other textile",
};

export const CATALOG_PRODUCT_STATUS_LABELS: Record<CatalogProductStatus, string> = {
  pending: "Pending",
  analyzed: "Analyzed",
  generated: "Generated",
  failed: "Failed",
  needs_review: "Needs review",
};

export const CATALOG_PRESENTATION_OPTIONS: {
  id: CatalogPresentation;
  label: string;
  description: string;
}[] = [
  {
    id: "auto",
    label: "Auto Detect",
    description: "Detect whether each product is a saree, fabric or another textile and pick the template automatically.",
  },
  {
    id: "saree-draping",
    label: "Saree Draping",
    description: "Drape every product as a saree on the catalog mannequin look.",
  },
  {
    id: "fabric-photography",
    label: "Fabric Photography",
    description: "Present every product as a neatly photographed fabric swatch.",
  },
];

/** Presentation modes offered for Excel barcode imports (Smart Auto → Custom Template). */
export const EXCEL_PRESENTATION_OPTIONS: {
  id: CatalogPresentation;
  label: string;
  description: string;
}[] = [
  {
    id: "auto",
    label: "Smart Auto",
    description: "Detect the product type automatically and choose the best presentation for each barcode.",
  },
  {
    id: "saree-draping",
    label: "Saree Draping",
    description: "Drape every product using the Saree to Black Mannequin or selected AI model template.",
  },
  {
    id: "fabric-photography",
    label: "Fabric Photography",
    description: "Premium textile photography with natural folds, spiral or flowing fabric compositions.",
  },
  {
    id: "custom-template",
    label: "Custom Template",
    description: "Use a template you choose from the existing template library for every barcode.",
  },
];

export const CATALOG_PROCESSING_MODE_OPTIONS: {
  id: CatalogProcessingMode;
  label: string;
  description: string;
}[] = [
  {
    id: "analyze_only",
    label: "Analyze Only",
    description: "Identify products, analyze attributes, choose templates and build prompts without paid image generation.",
  },
  {
    id: "analyze_generate",
    label: "Analyze & Generate",
    description: "Analyze each product and generate catalog images within the maximum generation budget.",
  },
];

export const CATALOG_QUALITY_OPTIONS: { id: "low" | "medium" | "high"; label: string }[] = [
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
];

export const CATALOG_PRODUCT_LIMITS = [1, 5, 10, 25, 50, 100, "all"] as const;
export type CatalogProductLimit = (typeof CATALOG_PRODUCT_LIMITS)[number];

export type CatalogSourceImage = {
  key: string;
  fileName: string;
  url: string;
};

export type CatalogFolderProductView = {
  productKey: string;
  label: string;
  imageKeys: string[];
  images: CatalogSourceImage[];
  status?: CatalogProductStatus;
  lastError?: string;
  lastTemplateId?: string;
  /** Barcode extracted from the R2 object key/file name. */
  barcode: string;
  erpMatchStatus?: ErpMatchStatus;
  erpMatchCode?: string;
  erp?: ErpProductSnapshot;
  erpFingerprint?: string;
  erpMessage?: string;
  erpChanged?: boolean;
  manualDescription?: string;
  analysis?: ProductAttributes;
  productKind?: CatalogProductKind;
  selectedTemplateName?: string;
  prompt?: string;
  generatedImageUrl?: string;
  fidelityCheck?: {
    checked: boolean;
    passed: boolean;
    score?: number;
    issues: string[];
  };
  reviewReason?: string;
};

export type CatalogFolderSummary = {
  folder: string;
  totalImages: number;
  productCount: number;
  generatedCount: number;
  analyzedCount: number;
  pendingCount: number;
  failedCount: number;
  needsReviewCount?: number;
  products: CatalogFolderProductView[];
};

export type GroupedProduct = {
  productKey: string;
  label: string;
  imageKeys: string[];
};

export type CatalogProductProfile = {
  category: string;
  subjectId: string;
  backgroundId: string;
  poseId: string;
  lighting: string;
  outfitType?: string;
};

const IMAGE_EXTENSION_RE = /\.(jpe?g|png|webp)$/i;

export function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

export function isCatalogImageKey(key: string): boolean {
  return IMAGE_EXTENSION_RE.test(key);
}

export function sanitizeFolderSegment(folder: string): string {
  const safe = folder
    .split("/")
    .map((segment) =>
      segment
        .trim()
        .replace(/[^a-zA-Z0-9._-]+/g, "-")
        .replace(/\.{2,}/g, ".")
        .replace(/^[-.]+|[-.]+$/g, "")
        .slice(0, 64),
    )
    .filter(Boolean)
    .join("/");
  return safe || "folder";
}

export function automationOutputPrefix(folder: string): string {
  return `outputs/${sanitizeFolderSegment(folder)}`;
}

/**
 * Derives the Cloudflare R2 folder from a barcode prefix.
 * Examples: 6A1234 -> 6A, 12A1456 -> 12A, 10A3664 -> 10A.
 */
export function barcodeR2Folder(barcode: string): string | null {
  const normalized = normalizeBarcode(barcode);
  const match = normalized.match(/^(\d+[A-Z]+)/);
  return match ? match[1] : null;
}

/**
 * True only when the R2 object key belongs to the exact barcode product.
 * Prevents partial matches such as 12A1456 matching 12A14560 or 12A1456A.
 * Supported layouts:
 *   images/12A/12A1456.jpg
 *   images/12A/12A1456_1.jpg
 *   images/12A/12A1456_2.webp
 *   images/12A/12A1456_closeup.jpg
 *   images/12A/12A1456 (1).jpg
 *   images/12A/12A1456/anything.jpg
 */
export function isBarcodeImageKey(key: string, folder: string, barcode: string): boolean {
  if (!isCatalogImageKey(key)) return false;
  const safeFolder = folder.replace(/^\/+|\/+$/g, "");
  const prefix = `${CATALOG_R2_PREFIX}${safeFolder}/`;
  if (!safeFolder || !key.startsWith(prefix)) return false;
  const rel = key.slice(prefix.length);
  if (!rel) return false;
  const segments = rel.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) return false;
  const target = normalizeBarcode(barcode);
  if (!target) return false;
  if (segments.length > 1) {
    // Subfolder products: the folder name (or its view-stripped base) must equal the barcode.
    const folderName = normalizeBarcode(analyzeStem(segments[0]).base);
    return folderName === target || normalizeBarcode(segments[0]) === target;
  }
  const stem = stripExtension(segments[0]);
  const candidate = normalizeBarcode(analyzeStem(stem).base);
  return candidate === target;
}

/** Sorted image keys that belong to the exact barcode inside one R2 folder. */
export function barcodeImageKeys(folder: string, keys: string[], barcode: string): string[] {
  return keys.filter((key) => isBarcodeImageKey(key, folder, barcode)).sort(naturalCompare);
}

/**
 * Generated catalog images are stored separately from original R2 sources:
 * ai-generated/catalog/<folder>/<barcode>/...
 */
export function excelOutputPrefix(folder: string, barcode: string): string {
  const barcodeSegment = sanitizeFolderSegment(normalizeBarcode(barcode) || "product");
  return `ai-generated/catalog/${sanitizeFolderSegment(folder)}/${barcodeSegment}`;
}

/** Presentation option label for a given mode (used in results/UI). */
export function presentationLabel(presentation: CatalogPresentation): string {
  return (
    EXCEL_PRESENTATION_OPTIONS.find((option) => option.id === presentation)?.label ??
    (presentation === "custom-template" ? "Custom Template" : "Smart Auto")
  );
}

export function normalizeBarcode(value: string): string {
  return value.replace(/\s+/g, "").trim().toUpperCase();
}

/**
 * Extracts the product barcode from an R2 file name or key by removing the
 * extension and view suffixes such as _1, _2, _closeup, _front, (1).
 * Example: images/12A/12A1833_closeup.jpg -> 12A1833
 */
export function extractBarcodeFromFileName(fileName: string): string {
  const name = fileName.split("/").pop() ?? fileName;
  const stem = stripExtension(name.trim());
  if (!stem) return "";
  return normalizeBarcode(analyzeStem(stem).base);
}

export function extractBarcodeFromKey(key: string): string {
  const name = key.split("/").pop() ?? key;
  return extractBarcodeFromFileName(name);
}

/**
 * Resolves the barcode of a grouped product. Root products use the product key
 * (already stripped of view suffixes); subfolder products use the most common
 * image file base name, falling back to the subfolder name.
 */
export function extractProductBarcode(productKey: string, imageKeys: string[]): string {
  const counts = new Map<string, number>();
  for (const key of imageKeys) {
    const barcode = extractBarcodeFromKey(key);
    if (!barcode) continue;
    counts.set(barcode, (counts.get(barcode) ?? 0) + 1);
  }
  if (counts.size > 0) {
    const sorted = [...counts.entries()].sort(
      (a, b) => b[1] - a[1] || naturalCompare(a[0], b[0]),
    );
    return sorted[0][0];
  }
  const key = productKey.replace(/^\/+|\/+$/g, "");
  if (!key.includes("/")) return normalizeBarcode(analyzeStem(key).base || key);
  const last = key.split("/").pop() ?? key;
  return normalizeBarcode(last);
}

export function humanizeLabel(value: string, fallback = "Product"): string {
  const base = value
    .replace(/\.[^.]+$/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (base || fallback).slice(0, 80);
}

type StemCandidate = {
  stem: string;
  base: string;
  numeric: number | null;
  suffix: "keyword" | "numeric" | "none";
};

function stripExtension(name: string): string {
  return name.replace(/\.[^.]+$/, "");
}

/**
 * Splits a multi-view suffix from a file stem. Numeric suffixes (-1, _2) are
 * only treated as view markers when another file shares the same base, so
 * SKU-like names (saree-101) stay separate products.
 */
function analyzeStem(stem: string): StemCandidate {
  const trimmed = stem.trim();

  let match = trimmed.match(/^(.+?)\s*\(\d{1,2}\)$/);
  if (match && match[1].trim().length >= 2) {
    return { stem: trimmed, base: match[1].trim(), numeric: null, suffix: "keyword" };
  }

  match = trimmed.match(
    /^(.+?)[-_\s]+(?:view|front|back|side|detail|closeup|close-up|zoom|alt)[-_\s]*\d{0,2}$/i,
  );
  if (match && match[1].trim().length >= 2) {
    return { stem: trimmed, base: match[1].trim(), numeric: null, suffix: "keyword" };
  }

  match = trimmed.match(/^(.+?)[-_]v?(\d{1,2})$/i);
  if (match && match[1].trim().length >= 2) {
    const index = Number(match[2]);
    if (index >= 1 && index <= 12) {
      return { stem: trimmed, base: match[1].trim(), numeric: index, suffix: "numeric" };
    }
  }

  return { stem: trimmed, base: trimmed, numeric: null, suffix: "none" };
}

/**
 * Groups the image keys of one R2 folder into products:
 * - Images inside a subfolder belong to one product (subfolder = product key).
 * - Root images with view suffixes (front/back, _1/_2, (1)) group under the
 *   shared base name.
 * - Every other image is its own product.
 */
export function groupFolderImages(folder: string, keys: string[]): GroupedProduct[] {
  const safeFolder = folder.replace(/^\/+|\/+$/g, "");
  const prefix = `${CATALOG_R2_PREFIX}${safeFolder}/`;
  const products = new Map<string, { labelSource: string; imageKeys: string[] }>();

  const add = (productKey: string, labelSource: string, key: string) => {
    const current = products.get(productKey);
    if (current) {
      current.imageKeys.push(key);
    } else {
      products.set(productKey, { labelSource, imageKeys: [key] });
    }
  };

  const rootItems: (StemCandidate & { key: string })[] = [];

  for (const key of keys) {
    if (!isCatalogImageKey(key)) continue;
    const rel = key.startsWith(prefix) ? key.slice(prefix.length) : key.replace(/^images\//, "");
    if (!rel) continue;
    const segments = rel.split("/");
    if (segments.some((segment) => !segment || segment === "." || segment === "..")) continue;

    if (segments.length > 1) {
      const dir = segments.slice(0, -1).join("/");
      const labelSource = segments[segments.length - 2] ?? dir;
      add(dir, labelSource, key);
    } else {
      const stem = stripExtension(rel);
      rootItems.push({ ...analyzeStem(stem), key });
    }
  }

  const byBase = new Map<
    string,
    { keyword: boolean; numeric: Set<number>; items: (StemCandidate & { key: string })[] }
  >();

  for (const item of rootItems) {
    if (item.suffix === "none") continue;
    const bucket = byBase.get(item.base) ?? { keyword: false, numeric: new Set<number>(), items: [] };
    if (item.suffix === "keyword") bucket.keyword = true;
    if (item.numeric !== null) bucket.numeric.add(item.numeric);
    bucket.items.push(item);
    byBase.set(item.base, bucket);
  }

  const groupedStems = new Set<string>();
  for (const [base, bucket] of byBase) {
    const shouldMerge = bucket.keyword || bucket.numeric.size >= 2;
    if (!shouldMerge) continue;
    for (const item of bucket.items) {
      groupedStems.add(item.stem);
      add(base, base, item.key);
    }
  }

  for (const item of rootItems) {
    if (groupedStems.has(item.stem)) continue;
    add(item.stem, item.stem, item.key);
  }

  return [...products.entries()]
    .map(([productKey, value]) => ({
      productKey,
      label: humanizeLabel(value.labelSource),
      imageKeys: value.imageKeys.sort(naturalCompare),
    }))
    .sort((a, b) => naturalCompare(a.productKey, b.productKey));
}

export function shouldSkipProduct(
  status: CatalogProductStatus | undefined,
  skipGenerated: boolean,
  processingMode: CatalogProcessingMode,
): boolean {
  if (!skipGenerated) return false;
  if (status === "generated") return true;
  if (processingMode === "analyze_only" && status === "analyzed") return true;
  return false;
}

export function presentationHint(presentation: CatalogPresentation): string | undefined {
  if (presentation === "saree-draping") return "saree";
  if (presentation === "fabric-photography") return "raw fabric / loose textile";
  return undefined;
}

const SAREE_RE = /\bsaree?s?\b|\bsari\b/i;
const FABRIC_RE = /\bfabric\b|\bcloth\b|\btextile\b|\byardage\b|\buncut\b|\bmaterial\b|\bswatch\b/i;
const DUPATTA_RE = /\bdupatta\b|\bdupp?ata\b|\bchunni\b/i;
const GARMENT_RE =
  /\b(kurti|kurta|lehenga|blouse|choli|salwar|suit|gown|dress|shirt|tshirt|t-shirt|trouser|saree|sari|dupatta|dupp?ata|chunni|anarkali)\b/i;

export function detectProductKind(
  attributes: ProductAttributes | undefined,
  label: string,
  presentation: CatalogPresentation,
  printDescription?: string,
): CatalogProductKind {
  if (presentation === "saree-draping") return "saree";
  if (presentation === "fabric-photography") return "fabric";

  // The ERP Print Description is the primary textual reference when present.
  const erpDescription = (printDescription ?? "").trim();
  if (erpDescription) {
    if (SAREE_RE.test(erpDescription)) return "saree";
    if (DUPATTA_RE.test(erpDescription)) return "other-textile";
    if (FABRIC_RE.test(erpDescription)) return "fabric";
    if (/\bfaux\b/i.test(erpDescription)) return "fabric";
    if (GARMENT_RE.test(erpDescription)) return "other-textile";
  }

  const category = (attributes?.category ?? "").trim();
  if (SAREE_RE.test(category)) return "saree";
  if (FABRIC_RE.test(category)) return "fabric";
  if (DUPATTA_RE.test(category) || GARMENT_RE.test(category)) return "other-textile";

  const combined = [
    erpDescription,
    attributes?.category,
    attributes?.patternType,
    attributes?.fabricTexture,
    attributes?.motifs,
    label,
  ]
    .filter(Boolean)
    .join(" ");
  if (SAREE_RE.test(combined)) return "saree";
  if (DUPATTA_RE.test(combined) || GARMENT_RE.test(combined)) return "other-textile";
  if (FABRIC_RE.test(combined)) return "fabric";
  return "other-textile";
}

const CATEGORY_KEYWORDS: [RegExp, string][] = [
  [/\bsaree?s?\b|\bsari\b/, "saree"],
  [/\bdupatta\b|\bdupp?ata\b/, "dupatta"],
  [/\bblouse\b|\bcholi\b/, "blouse"],
  [/\blehenga\b/, "lehenga"],
  [/\bkurti\b|\bkurta\b/, "kurti"],
  [/\bsalwar\b/, "salwar-suit"],
  [/\bgown\b/, "gown"],
  [/\bdress\b/, "dress"],
  [/\bshirt\b/, "shirt"],
  [/\btrousers?\b|\bpants?\b/, "trousers"],
];

function matchCategoryKeywords(text: string): string | null {
  const description = text.trim().toLowerCase();
  if (!description) return null;
  for (const [pattern, category] of CATEGORY_KEYWORDS) {
    if (pattern.test(description)) return category;
  }
  return null;
}

export function matchGarmentCategory(
  attributes?: ProductAttributes,
  printDescription?: string,
): string {
  const raw = (attributes?.category ?? "").trim().toLowerCase();
  if (raw) {
    const direct = GARMENT_CATEGORIES.find(
      (item) => item.id === raw || item.name.toLowerCase() === raw,
    );
    if (direct) return direct.id;
    const alias = raw.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    const byAlias = GARMENT_CATEGORIES.find((item) => item.id === alias);
    if (byAlias) return byAlias.id;
    const byKeyword = matchCategoryKeywords(raw);
    if (byKeyword) return byKeyword;
  }
  return matchCategoryKeywords(printDescription ?? "") ?? "raw-fabric";
}

export function catalogProductProfile(
  kind: CatalogProductKind,
  attributes?: ProductAttributes,
  printDescription?: string,
): CatalogProductProfile {
  if (kind === "saree") {
    return {
      category: "saree",
      subjectId: "black-mannequin",
      backgroundId: "floral-showroom",
      poseId: "full-length-front",
      lighting: "soft-studio",
    };
  }
  if (kind === "fabric") {
    return {
      category: "raw-fabric",
      subjectId: "product-only",
      backgroundId: "ivory-studio",
      poseId: "fabric-close-up",
      lighting: "directional",
    };
  }
  const description = (printDescription ?? "").toLowerCase();
  const category = matchGarmentCategory(attributes, printDescription);
  return {
    category,
    subjectId: "product-only",
    backgroundId: "ivory-studio",
    poseId: /\bdupatta\b|\bdupp?ata\b/.test(description)
      ? "fabric-close-up"
      : "three-quarter",
    lighting: "soft-studio",
  };
}

const COLOUR_GROUPS: { name: string; words: string[] }[] = [
  { name: "red", words: ["red", "crimson", "scarlet", "maroon", "burgundy", "wine"] },
  { name: "blue", words: ["blue", "navy", "indigo", "cobalt", "azure", "royal-blue"] },
  { name: "green", words: ["green", "emerald", "olive", "mint", "sage"] },
  { name: "yellow", words: ["yellow", "mustard", "lemon"] },
  { name: "gold", words: ["gold", "golden"] },
  { name: "pink", words: ["pink", "rose", "magenta", "fuchsia", "peach"] },
  { name: "purple", words: ["purple", "violet", "lavender", "plum", "lilac"] },
  { name: "orange", words: ["orange", "rust", "coral"] },
  { name: "black", words: ["black"] },
  { name: "white", words: ["white", "ivory", "cream"] },
  { name: "beige", words: ["beige", "tan", "khaki"] },
  { name: "brown", words: ["brown", "coffee", "chocolate"] },
  { name: "grey", words: ["grey", "gray"] },
  { name: "silver", words: ["silver"] },
  { name: "teal", words: ["teal", "turquoise", "cyan", "aqua"] },
];

const FIBRE_WORDS = [
  "silk",
  "cotton",
  "linen",
  "georgette",
  "organza",
  "chiffon",
  "velvet",
  "rayon",
  "crepe",
  "net",
  "tissue",
  "banarasi",
  "kanchipuram",
  "chanderi",
];

function colourNamesIn(text: string): Set<string> {
  const found = new Set<string>();
  const lower = text.toLowerCase();
  for (const group of COLOUR_GROUPS) {
    if (group.words.some((word) => new RegExp(`\\b${word.replace(/-/g, "[-\\s]?")}\\b`).test(lower))) {
      found.add(group.name);
    }
  }
  return found;
}

function fibreNamesIn(text: string): Set<string> {
  const found = new Set<string>();
  const lower = text.toLowerCase();
  for (const word of FIBRE_WORDS) {
    if (new RegExp(`\\b${word}\\b`).test(lower)) found.add(word);
  }
  return found;
}

/**
 * Flags an ERP vs image-analysis conflict instead of silently inventing or
 * changing product details. Conservative: only explicit, concrete clashes in
 * documented colour or fibre are reported.
 */
export function detectErpImageConflict(
  snapshot: ErpProductSnapshot | undefined,
  attributes: ProductAttributes | undefined,
  manualDescription?: string,
): { conflict: boolean; reasons: string[] } {
  if (!attributes) return { conflict: false, reasons: [] };
  const description = [
    manualDescription ?? "",
    snapshot?.printDescription ?? "",
    snapshot?.colour ?? "",
  ]
    .filter(Boolean)
    .join(" ");
  if (!description.trim()) return { conflict: false, reasons: [] };

  const reasons: string[] = [];
  const erpColours = colourNamesIn(description);
  const detectedColourText = [
    attributes.primaryColor,
    attributes.secondaryColor,
    attributes.borderColor,
    attributes.palluColor,
  ]
    .filter(Boolean)
    .join(" ");
  const detectedColours = colourNamesIn(detectedColourText);
  if (erpColours.size > 0 && detectedColours.size > 0) {
    const overlap = [...erpColours].some((colour) => detectedColours.has(colour));
    if (!overlap) {
      reasons.push(
        `ERP description mentions ${[...erpColours].join(", ")} but the images were detected as ${[...detectedColours].join(", ")}.`,
      );
    }
  }

  const erpFibres = fibreNamesIn(description);
  const detectedFibres = fibreNamesIn(
    [attributes.fabricTexture, attributes.patternType, attributes.category]
      .filter(Boolean)
      .join(" "),
  );
  if (erpFibres.size > 0 && detectedFibres.size > 0) {
    const overlap = [...erpFibres].some((fibre) => detectedFibres.has(fibre));
    if (!overlap) {
      reasons.push(
        `ERP description mentions ${[...erpFibres].join(", ")} but the images were detected as ${[...detectedFibres].join(", ")}.`,
      );
    }
  }

  return { conflict: reasons.length > 0, reasons };
}

export type OfflineErpGate = {
  erpMatchStatus: ErpMatchStatus;
  erpMatchCode: string;
  /** Non-empty when the product must be flagged for human review. */
  reason?: string;
};

/**
 * ERP gate for one product when the ERP database is temporarily unreachable at
 * worker time. The Print Description snapshot already captured during
 * validation (or a manual description) is enough to generate with the real
 * product identity; products with no description context are flagged for
 * review instead of failing the whole batch or fabricating a description.
 */
export function offlineErpGate(input: {
  barcode?: string;
  erpMatchStatus?: ErpMatchStatus;
  erpMatchCode?: string;
  stored: ErpProductSnapshot | undefined;
  manualDescription?: string;
  allowMissingErpFallback: boolean;
  erpMessage?: string;
}): OfflineErpGate {
  const barcode = input.barcode ?? "";
  const manual = input.manualDescription?.trim() ?? "";
  const storedDescription = input.stored?.printDescription?.trim() ?? "";
  const status = input.erpMatchStatus ?? "not_found";

  if (status === "conflict") {
    return {
      erpMatchStatus: "conflict",
      erpMatchCode: input.erpMatchCode ?? ERP_MATCH_CODES.conflict,
      reason: `Multiple conflicting ERP records match barcode ${barcode}. Flagged for manual review.`,
    };
  }
  if (manual) {
    return { erpMatchStatus: "manual", erpMatchCode: ERP_MATCH_CODES.manual };
  }
  if (storedDescription) {
    // The description was resolved from the ERP during validation; keep the
    // matched status so reports and history stay accurate.
    return { erpMatchStatus: "matched", erpMatchCode: ERP_MATCH_CODES.matched };
  }
  if (input.allowMissingErpFallback) {
    return {
      erpMatchStatus: status === "matched" ? "not_found" : status,
      erpMatchCode:
        status === "matched" ? ERP_MATCH_CODES.not_found : input.erpMatchCode ?? ERP_MATCH_CODES.not_found,
    };
  }
  const suffix = input.erpMessage?.trim() ? ` (${input.erpMessage.trim()})` : "";
  return {
    erpMatchStatus: "unavailable",
    erpMatchCode: ERP_MATCH_CODES.unavailable,
    reason: `No ERP Print Description was captured for barcode ${barcode} during validation and the ERP database is temporarily unreachable${suffix}. Retry this product once the ERP connection is restored.`,
  };
}

const SAREe_TEMPLATE_PREFERENCE = [
  "saree-black-mannequin",
  "saree-white-mannequin",
  "saree-indian-model",
  "saree-front-view",
  "premium-flat-lay",
];

const FABRIC_TEMPLATE_PREFERENCE = [
  "premium-flat-lay",
  "border-macro",
  "fabric-to-outfit",
  "saree-black-mannequin",
];

/** Picks an existing enabled template for the detected product kind. */
export function selectTemplateForProduct(
  templates: TemplateRecord[],
  kind: CatalogProductKind,
): TemplateRecord | null {
  const enabled = templates.filter((template) => template.enabled);
  if (enabled.length === 0) return null;
  const preference = kind === "saree" ? SAREe_TEMPLATE_PREFERENCE : FABRIC_TEMPLATE_PREFERENCE;
  for (const id of preference) {
    const found = enabled.find((template) => template.id === id);
    if (found) return found;
  }
  const byCategory =
    kind === "saree"
      ? enabled.find((template) => template.category === "saree")
      : enabled.find(
          (template) => template.category === "product" || template.category === "fabric",
        );
  return byCategory ?? enabled.find((template) => template.isDefault) ?? enabled[0];
}
