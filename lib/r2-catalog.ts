import {
  CATALOG_R2_PREFIX,
  ERP_MATCH_CODES,
  extractProductBarcode,
  groupFolderImages,
  isCatalogImageKey,
  naturalCompare,
  type CatalogFolderProductView,
  type CatalogFolderSummary,
} from "./catalog-automation";
import {
  erpCatalogStatus,
  lookupErpProducts,
  type ErpCatalogStatus,
  type ErpResolution,
} from "./erp";
import {
  isR2Configured,
  listR2Objects,
  r2PublicUrl,
} from "./storage";
import { listCatalogProducts } from "./store";

export class CatalogR2Error extends Error {}

export type CatalogFolderListing = {
  folders: CatalogFolderSummary[];
  erp: ErpCatalogStatus;
};

/**
 * Lists top-level folders under the images/ prefix in the configured R2 bucket,
 * groups each folder's images into products, joins the user's product history
 * and attaches a read-only ERP snapshot per extracted barcode. Read-only: it
 * never modifies or deletes source objects and never writes to the ERP database.
 */
export async function listCatalogFolders(userId: string): Promise<CatalogFolderListing> {
  if (!isR2Configured()) {
    throw new CatalogR2Error(
      "Cloudflare R2 is not configured. Set R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME and the endpoint/public URL, then restart the app and worker.",
    );
  }

  const objects = await listR2Objects(CATALOG_R2_PREFIX);
  const folderKeys = new Map<string, string[]>();

  for (const object of objects) {
    if (!isCatalogImageKey(object.key)) continue;
    const rest = object.key.slice(CATALOG_R2_PREFIX.length);
    if (!rest) continue;
    const slash = rest.indexOf("/");
    if (slash <= 0) continue;
    const folder = rest.slice(0, slash);
    if (!folder || folder.startsWith(".")) continue;
    const list = folderKeys.get(folder) ?? [];
    list.push(object.key);
    folderKeys.set(folder, list);
  }

  const registry = await listCatalogProducts(userId);
  const registryByKey = new Map(
    registry.map((record) => [`${record.folder}::${record.productKey}`, record]),
  );

  const groupedByFolder = new Map<string, ReturnType<typeof groupFolderImages>>();
  const barcodeByKey = new Map<string, string>();
  const allBarcodes: string[] = [];

  for (const [folder, keys] of folderKeys) {
    const grouped = groupFolderImages(folder, keys);
    groupedByFolder.set(folder, grouped);
    for (const product of grouped) {
      const barcode = extractProductBarcode(product.productKey, product.imageKeys);
      barcodeByKey.set(`${folder}::${product.productKey}`, barcode);
      if (barcode) allBarcodes.push(barcode);
    }
  }

  let erp = await erpCatalogStatus();
  let erpMap = new Map<string, ErpResolution>();
  let erpAvailable = false;
  if (erp.available && allBarcodes.length > 0) {
    try {
      erpMap = await lookupErpProducts(allBarcodes);
      erpAvailable = true;
    } catch (error) {
      erpAvailable = false;
      erp = {
        ...erp,
        available: false,
        message:
          error instanceof Error
            ? error.message
            : "The Woven Essence ERP database could not be reached.",
      };
    }
  } else if (erp.available) {
    erpAvailable = true;
  }

  const now = new Date().toISOString();
  const folders: CatalogFolderSummary[] = [];

  for (const [folder, keys] of folderKeys) {
    const grouped = groupedByFolder.get(folder) ?? [];

    const products: CatalogFolderProductView[] = grouped.map((product) => {
      const joinKey = `${folder}::${product.productKey}`;
      const record = registryByKey.get(joinKey);
      const barcode = barcodeByKey.get(joinKey) ?? "";
      const resolution = erpAvailable ? erpMap.get(barcode) : undefined;

      let erpMatchStatus = record?.erpMatchStatus;
      let erpMatchCode = record?.erpMatchCode;
      let erpSnapshot = record?.erp;
      let erpFingerprint = record?.erpFingerprint;
      let erpMessage: string | undefined;
      let erpChanged = record?.erpChanged;

      if (!erpAvailable) {
        erpMessage = erp.message;
        if (!record?.erpMatchStatus) {
          erpMatchStatus = "unavailable";
          erpMatchCode = ERP_MATCH_CODES.unavailable;
        }
      } else if (resolution) {
        erpMessage = resolution.message;
        erpMatchStatus = resolution.status;
        erpMatchCode = resolution.matchCode;
        erpSnapshot = resolution.snapshot
          ? { ...resolution.snapshot, fetchedAt: now }
          : undefined;
        erpFingerprint = resolution.snapshot?.fingerprint;
      }

      // A manually approved description overrides missing/conflicting ERP data.
      if (record?.manualDescription) {
        erpMatchStatus = "manual";
        erpMatchCode = ERP_MATCH_CODES.manual;
      }

      if (erpAvailable && record?.status === "generated") {
        const baseline = record.generatedErpFingerprint ?? record.erpFingerprint;
        if (baseline && erpFingerprint) {
          erpChanged = baseline !== erpFingerprint;
        }
      }

      return {
        productKey: product.productKey,
        label: product.label,
        imageKeys: product.imageKeys,
        images: product.imageKeys.map((key) => ({
          key,
          fileName: key.split("/").pop() ?? key,
          url: r2PublicUrl(key),
        })),
        status: record?.status,
        lastError: record?.error,
        lastTemplateId: record?.templateId,
        barcode,
        erpMatchStatus,
        erpMatchCode,
        erp: erpSnapshot,
        erpFingerprint,
        erpMessage,
        erpChanged,
        manualDescription: record?.manualDescription,
        analysis: record?.analysis,
        productKind: record?.productKind,
        selectedTemplateName: record?.selectedTemplateName,
        prompt: record?.prompt,
        generatedImageUrl: record?.generatedImageUrl,
        fidelityCheck: record?.fidelityCheck,
        reviewReason: record?.reviewReason,
      };
    });

    const countStatus = (status: string) =>
      products.filter((product) => product.status === status).length;

    folders.push({
      folder,
      totalImages: keys.length,
      productCount: products.length,
      generatedCount: countStatus("generated"),
      analyzedCount: countStatus("analyzed"),
      pendingCount: countStatus("pending"),
      failedCount: countStatus("failed"),
      needsReviewCount: countStatus("needs_review"),
      products,
    });
  }

  folders.sort((a, b) => naturalCompare(a.folder, b.folder));
  return { folders, erp };
}
