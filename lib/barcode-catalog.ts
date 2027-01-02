import {
  CATALOG_R2_PREFIX,
  ERP_MATCH_CODES,
  barcodeImageKeys,
  barcodeR2Folder,
  normalizeBarcode,
} from "./catalog-automation";
import { isBulkJobActive } from "./bulk";
import {
  erpCatalogStatus,
  lookupErpProducts,
  normalizeErpBarcode,
  type ErpCatalogStatus,
  type ErpResolution,
} from "./erp";
import { isR2Configured, listR2Objects, r2PublicUrl } from "./storage";
import { listBulkJobs, listCatalogProducts } from "./store";
import type {
  BulkJobRecord,
  CatalogProductRecord,
  CatalogProductStatus,
  ErpMatchStatus,
  ErpProductSnapshot,
} from "./types";

/**
 * Server-side validation of Excel barcodes against Cloudflare R2 and the
 * read-only Woven Essence ERP database.
 *
 * - Original R2 images are only listed (never modified or deleted).
 * - ERP access is strictly read-only through lib/erp.
 * - Barcode matching is exact: 12A1456 never matches 12A14560.
 */

export type BarcodeR2Status = "found" | "not_found" | "invalid_barcode" | "r2_unavailable";

export type BarcodeReferenceImage = {
  key: string;
  fileName: string;
  url: string;
};

export type ExistingGenerationStatus = CatalogProductStatus | "in_progress" | "not_generated";

export type BarcodeValidationRow = {
  serial: number;
  rowNumber: number;
  barcode: string;
  folder: string | null;
  images: BarcodeReferenceImage[];
  imageCount: number;
  r2Status: BarcodeR2Status;
  r2Message?: string;
  erpStatus: ErpMatchStatus;
  erpMatchCode: string;
  erpMessage?: string;
  erp?: ErpProductSnapshot;
  erpFingerprint?: string;
  printDescription: string;
  itemCode: string;
  existingStatus: ExistingGenerationStatus;
  existingJobId?: string;
  existingJobName?: string;
  existingGeneratedImageUrl?: string;
  previouslyGenerated: boolean;
  ready: boolean;
  issues: string[];
};

export type BarcodeValidationSummary = {
  totalExcelRows: number;
  uniqueBarcodes: number;
  duplicateBarcodes: number;
  duplicateBarcodeCount: number;
  imagesFound: number;
  imagesNotFound: number;
  erpRecordsFound: number;
  erpRecordsMissing: number;
  previouslyGenerated: number;
  readyForGeneration: number;
};

export type BarcodeValidationResult = {
  rows: BarcodeValidationRow[];
  summary: BarcodeValidationSummary;
  r2Configured: boolean;
  erp: ErpCatalogStatus;
};

export type BarcodeValidationEntry = {
  barcode: string;
  rowNumber?: number;
};

export type BarcodeValidationDeps = {
  isR2Configured?: () => boolean;
  listKeys?: (prefix: string) => Promise<string[]>;
  publicUrl?: (key: string) => string;
  erpStatus?: () => Promise<ErpCatalogStatus>;
  lookupErp?: (barcodes: string[]) => Promise<Map<string, ErpResolution>>;
  listRegistry?: (userId: string) => Promise<CatalogProductRecord[]>;
  listJobs?: (userId: string) => Promise<BulkJobRecord[]>;
};

export type BarcodeValidationOptions = {
  allowMissingErpFallback?: boolean;
  totalExcelRows?: number;
  duplicateRowCount?: number;
  duplicateBarcodeCount?: number;
  deps?: BarcodeValidationDeps;
};

export const EXISTING_STATUS_LABELS: Record<ExistingGenerationStatus, string> = {
  not_generated: "Not generated",
  in_progress: "In progress",
  pending: "Pending",
  analyzed: "Analyzed",
  generated: "Previously generated",
  failed: "Failed earlier",
  needs_review: "Needs review",
};

export const R2_STATUS_LABELS: Record<BarcodeR2Status, string> = {
  found: "Images found",
  not_found: "Images not found",
  invalid_barcode: "Unsupported barcode",
  r2_unavailable: "R2 unavailable",
};

function isErpMissing(status: ErpMatchStatus): boolean {
  return status !== "matched" && status !== "manual";
}

function isErpReady(status: ErpMatchStatus, allowMissingErpFallback: boolean): boolean {
  if (status === "matched" || status === "manual") return true;
  if (status === "not_found" || status === "print_description_missing") {
    return allowMissingErpFallback;
  }
  return false;
}

function defaultDeps(): Required<BarcodeValidationDeps> {
  return {
    isR2Configured,
    listKeys: async (prefix) => (await listR2Objects(prefix)).map((entry) => entry.key),
    publicUrl: (key) => {
      try {
        return r2PublicUrl(key);
      } catch {
        return "";
      }
    },
    erpStatus: erpCatalogStatus,
    lookupErp: lookupErpProducts,
    listRegistry: listCatalogProducts,
    listJobs: listBulkJobs,
  };
}

/**
 * Validates each unique barcode against R2 (exact barcode match inside the
 * prefix-derived folder) and ERP (read-only barcodeLabel lookup), joins the
 * user's generation history and returns row detail plus summary counters.
 */
export async function validateBarcodes(
  userId: string,
  entries: BarcodeValidationEntry[],
  options: BarcodeValidationOptions = {},
): Promise<BarcodeValidationResult> {
  const deps = { ...defaultDeps(), ...(options.deps ?? {}) };
  const allowMissingErpFallback = options.allowMissingErpFallback === true;

  // Keep first occurrence order and normalize/dedupe defensively.
  const unique: { barcode: string; rowNumber: number }[] = [];
  const seen = new Set<string>();
  entries.forEach((entry, index) => {
    const barcode = normalizeBarcode(entry.barcode ?? "");
    if (!barcode || seen.has(barcode)) return;
    seen.add(barcode);
    unique.push({ barcode, rowNumber: entry.rowNumber ?? index + 2 });
  });
  const barcodes = unique.map((entry) => entry.barcode);

  const r2Configured = deps.isR2Configured();

  // ── R2 exact image lookup ────────────────────────────────────────────────
  const folderCache = new Map<string, { keys: string[]; error?: string }>();
  const folderOf = new Map<string, string | null>();
  const foldersToLoad = new Set<string>();
  for (const { barcode } of unique) {
    const folder = barcodeR2Folder(barcode);
    folderOf.set(barcode, folder);
    if (folder && r2Configured) foldersToLoad.add(folder);
  }
  await Promise.all(
    [...foldersToLoad].map(async (folder) => {
      try {
        const keys = await deps.listKeys(`${CATALOG_R2_PREFIX}${folder}/`);
        folderCache.set(folder, { keys });
      } catch (error) {
        folderCache.set(folder, {
          keys: [],
          error:
            error instanceof Error
              ? error.message
              : `The R2 folder images/${folder}/ could not be listed.`,
        });
      }
    }),
  );

  // ── ERP lookup (read-only) ───────────────────────────────────────────────
  let erp: ErpCatalogStatus = await deps.erpStatus();
  let erpMap = new Map<string, ErpResolution>();
  if (erp.available && barcodes.length > 0) {
    try {
      erpMap = await deps.lookupErp(barcodes);
    } catch (error) {
      erp = {
        ...erp,
        available: false,
        message:
          error instanceof Error
            ? error.message
            : "The Woven Essence ERP database could not be reached.",
      };
    }
  }

  // ── Existing generations / registry ──────────────────────────────────────
  const [registry, jobs] = await Promise.all([
    deps.listRegistry(userId).catch(() => [] as CatalogProductRecord[]),
    deps.listJobs(userId).catch(() => [] as BulkJobRecord[]),
  ]);
  const registryByKey = new Map(
    registry.map((record) => [`${record.folder}::${record.productKey}`, record]),
  );

  const activeJobByBarcode = new Map<
    string,
    { jobId: string; jobName: string; status: string }
  >();
  for (const job of jobs) {
    if (!isBulkJobActive(job.status)) continue;
    for (const item of job.items) {
      const barcode = normalizeBarcode(item.barcode ?? "");
      if (!barcode) continue;
      if (item.status === "processing" || item.status === "queued") {
        activeJobByBarcode.set(barcode, {
          jobId: job.id,
          jobName: job.name,
          status: item.status,
        });
      }
    }
  }

  const now = new Date().toISOString();
  const rows: BarcodeValidationRow[] = unique.map((entry, index) => {
    const { barcode, rowNumber } = entry;
    const folder = folderOf.get(barcode) ?? null;
    const issues: string[] = [];

    let r2Status: BarcodeR2Status = "not_found";
    let r2Message: string | undefined;
    let images: BarcodeReferenceImage[] = [];

    if (!folder) {
      r2Status = "invalid_barcode";
      r2Message = `Barcode ${barcode} does not start with a folder prefix (example: 12A1456 → images/12A/).`;
      issues.push(r2Message);
    } else if (!r2Configured) {
      r2Status = "r2_unavailable";
      r2Message = "Cloudflare R2 is not configured on the server.";
      issues.push(r2Message);
    } else {
      const listing = folderCache.get(folder);
      if (listing?.error) {
        r2Status = "r2_unavailable";
        r2Message = listing.error;
        issues.push(listing.error);
      } else {
        const keys = barcodeImageKeys(folder, listing?.keys ?? [], barcode);
        if (keys.length === 0) {
          r2Status = "not_found";
          r2Message = `No reference images found in images/${folder}/ for barcode ${barcode}.`;
          issues.push(r2Message);
        } else {
          r2Status = "found";
          images = keys.map((key) => ({
            key,
            fileName: key.split("/").pop() ?? key,
            url: deps.publicUrl(key),
          }));
        }
      }
    }

    const resolution = erp.available ? erpMap.get(normalizeErpBarcode(barcode)) : undefined;
    let erpStatus: ErpMatchStatus;
    let erpMatchCode: string;
    let erpMessage: string | undefined;
    let snapshot: ErpProductSnapshot | undefined;
    if (!erp.available) {
      erpStatus = "unavailable";
      erpMatchCode = ERP_MATCH_CODES.unavailable;
      erpMessage = erp.message;
    } else if (resolution) {
      erpStatus = resolution.status;
      erpMatchCode = resolution.matchCode;
      erpMessage = resolution.message;
      snapshot = resolution.snapshot ? { ...resolution.snapshot, fetchedAt: now } : undefined;
    } else {
      erpStatus = "not_found";
      erpMatchCode = ERP_MATCH_CODES.not_found;
      erpMessage = `Barcode ${barcode} was not found in the ERP barcodeLabel collection.`;
    }

    if (erpStatus !== "matched" && erpMessage) {
      issues.push(erpMessage);
    } else if (erpStatus === "conflict" && !erpMessage) {
      issues.push(`Multiple conflicting ERP records match barcode ${barcode}.`);
    }
    const erpReady = isErpReady(erpStatus, allowMissingErpFallback);
    if (!erpReady && erpStatus === "not_found" && !erp.available) {
      // Message already pushed above.
    } else if (
      !erpReady &&
      (erpStatus === "not_found" || erpStatus === "print_description_missing") &&
      !allowMissingErpFallback
    ) {
      issues.push(
        `No usable ERP Print Description for barcode ${barcode}. Enable AI-only classification or resolve the ERP record.`,
      );
    }

    const registryKey = `${folder ?? ""}::${barcode}`;
    const record = registryByKey.get(registryKey);
    const inProgress = activeJobByBarcode.get(barcode);

    let existingStatus: ExistingGenerationStatus = "not_generated";
    if (inProgress) existingStatus = "in_progress";
    else if (record?.status) existingStatus = record.status;

    const previouslyGenerated =
      existingStatus === "generated" || Boolean(record?.generatedImageUrl);

    const ready = r2Status === "found" && erpReady;

    return {
      serial: index + 1,
      rowNumber,
      barcode,
      folder,
      images,
      imageCount: images.length,
      r2Status,
      r2Message,
      erpStatus,
      erpMatchCode,
      erpMessage,
      erp: snapshot,
      erpFingerprint: snapshot?.fingerprint,
      printDescription: snapshot?.printDescription ?? "",
      itemCode: snapshot?.itemCode ?? "",
      existingStatus,
      existingJobId: inProgress?.jobId ?? record?.jobId,
      existingJobName: inProgress?.jobName,
      existingGeneratedImageUrl: record?.generatedImageUrl,
      previouslyGenerated,
      ready,
      issues,
    };
  });

  const summary: BarcodeValidationSummary = {
    totalExcelRows: options.totalExcelRows ?? rows.length,
    uniqueBarcodes: rows.length,
    duplicateBarcodes: options.duplicateRowCount ?? 0,
    duplicateBarcodeCount: options.duplicateBarcodeCount ?? 0,
    imagesFound: rows.filter((row) => row.r2Status === "found").length,
    imagesNotFound: rows.filter((row) => row.r2Status !== "found").length,
    erpRecordsFound: rows.filter((row) => row.erpStatus === "matched").length,
    erpRecordsMissing: rows.filter((row) => isErpMissing(row.erpStatus)).length,
    previouslyGenerated: rows.filter((row) => row.previouslyGenerated).length,
    readyForGeneration: rows.filter((row) => row.ready).length,
  };

  return { rows, summary, r2Configured, erp };
}
