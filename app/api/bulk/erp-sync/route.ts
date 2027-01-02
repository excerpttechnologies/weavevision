import { NextResponse } from "next/server";
import {
  errorResponse,
  logServerError,
  readJson,
  requireBulkApiUser
} from "@/lib/api";
import {
  ERP_MATCH_CODES,
  extractProductBarcode,
} from "@/lib/catalog-automation";
import {
  erpCatalogStatus,
  lookupErpProducts,
  normalizeErpBarcode,
  type ErpResolution,
} from "@/lib/erp";
import { rateLimit } from "@/lib/rate-limit";
import { erpSyncSchema } from "@/lib/schemas";
import {
  listBulkJobs,
  listCatalogProducts,
  saveBulkJob,
  saveCatalogProduct,
} from "@/lib/store";
import type { ErpMatchStatus, ErpProductSnapshot } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * "Sync ERP Product Details": refreshes the read-only ERP metadata snapshot for
 * the user's catalog products and automation jobs. It never changes generated
 * images, never regenerates and never writes to the ERP database. A changed
 * ERP Print Description is flagged with erpChanged for human review only.
 */
export async function POST(request: Request) {
  const auth = await requireBulkApiUser();
  if (auth.response) return auth.response;

  const limit = rateLimit(`erp-sync:${auth.userId}`, 20, 60_000);
  if (!limit.ok) {
    return errorResponse(
      `Too many ERP sync requests. Try again in ${limit.retryAfterSeconds} seconds.`,
      429,
    );
  }

  const parsed = erpSyncSchema.safeParse(await readJson(request));
  if (!parsed.success) return errorResponse("Invalid sync request.", 400);
  const folders = parsed.data.folders?.length ? new Set(parsed.data.folders) : null;

  const erp = await erpCatalogStatus();
  if (!erp.available) {
    return errorResponse(
      erp.message ??
        "The Woven Essence ERP database is unavailable. ERP-dependent processing is paused until the connection is restored.",
      503,
      { code: "erp_unavailable" },
    );
  }

  try {
    const records = (await listCatalogProducts(auth.userId)).filter(
      (record) => !folders || folders.has(record.folder),
    );

    const barcodeOf = (record: { barcode?: string; productKey: string; imageKeys: string[] }) =>
      record.barcode || extractProductBarcode(record.productKey, record.imageKeys);

    const barcodes = [...new Set(records.map((record) => barcodeOf(record)).filter(Boolean))];
    let resolutions = new Map<string, ErpResolution>();
    if (barcodes.length > 0) {
      try {
        resolutions = await lookupErpProducts(barcodes);
      } catch (error) {
        return errorResponse(
          error instanceof Error
            ? error.message
            : "The Woven Essence ERP database could not be reached.",
          503,
          { code: "erp_unavailable" },
        );
      }
    }

    const now = new Date().toISOString();
    const summary = {
      synced: 0,
      changed: 0,
      matched: 0,
      notFound: 0,
      missingPrintDescription: 0,
      conflicts: 0,
    };

    type SnapshotUpdate = {
      erp?: ErpProductSnapshot;
      erpMatchStatus: ErpMatchStatus;
      erpMatchCode?: string;
      erpFingerprint?: string;
      generatedErpFingerprint?: string;
      erpChanged: boolean;
      erpSyncedAt: string;
    };
    const updatesByKey = new Map<string, SnapshotUpdate>();

    for (const record of records) {
      const barcode = barcodeOf(record);
      const resolution = barcode ? resolutions.get(normalizeErpBarcode(barcode)) : undefined;
      if (!resolution) continue;

      const snapshot = resolution.snapshot
        ? { ...resolution.snapshot, fetchedAt: now }
        : undefined;
      const freshFingerprint = snapshot?.fingerprint;
      const baseline = record.generatedErpFingerprint ?? record.erpFingerprint;

      let erpChanged = record.erpChanged ?? false;
      if (record.status === "generated" && baseline) {
        if (freshFingerprint && baseline !== freshFingerprint) erpChanged = true;
        else if (freshFingerprint && baseline === freshFingerprint) erpChanged = false;
      }

      let erpMatchStatus = resolution.status;
      let erpMatchCode = resolution.matchCode;
      if (record.manualDescription) {
        erpMatchStatus = "manual";
        erpMatchCode = ERP_MATCH_CODES.manual;
      }

      const update: SnapshotUpdate = {
        erp: snapshot,
        erpMatchStatus,
        erpMatchCode,
        erpFingerprint: freshFingerprint,
        // Preserve the fingerprint used for the last paid generation so future
        // syncs keep detecting ERP drift until the product is regenerated.
        generatedErpFingerprint:
          record.generatedErpFingerprint ??
          (record.status === "generated" ? baseline : undefined),
        erpChanged,
        erpSyncedAt: now,
      };
      updatesByKey.set(`${record.folder}::${record.productKey}`, update);

      await saveCatalogProduct({
        ...record,
        barcode,
        ...update,
        updatedAt: now,
      });

      summary.synced += 1;
      if (erpChanged && !record.erpChanged) summary.changed += 1;
      if (erpMatchStatus === "matched") summary.matched += 1;
      else if (erpMatchStatus === "not_found") summary.notFound += 1;
      else if (erpMatchStatus === "print_description_missing")
        summary.missingPrintDescription += 1;
      else if (erpMatchStatus === "conflict") summary.conflicts += 1;
    }

    // Keep existing automation jobs' dashboard columns in sync.
    const jobs = await listBulkJobs(auth.userId);
    for (const job of jobs) {
      let touched = false;
      for (const item of job.items) {
        if (!item.sourceFolder || !item.sourceProductKey) continue;
        if (folders && !folders.has(item.sourceFolder)) continue;
        const update = updatesByKey.get(`${item.sourceFolder}::${item.sourceProductKey}`);
        if (!update) continue;
        item.barcode = item.barcode || barcodeOf({
          barcode: item.barcode,
          productKey: item.sourceProductKey,
          imageKeys: item.sourceImageKeys ?? [],
        });
        item.erp = update.erp;
        item.erpMatchStatus = item.manualDescription ? "manual" : update.erpMatchStatus;
        item.erpMatchCode = item.manualDescription
          ? ERP_MATCH_CODES.manual
          : update.erpMatchCode;
        item.erpFingerprint = update.erpFingerprint;
        item.generatedErpFingerprint =
          item.generatedErpFingerprint ?? update.generatedErpFingerprint;
        item.erpChanged = update.erpChanged;
        item.erpSyncedAt = now;
        touched = true;
      }
      if (touched) {
        job.updatedAt = now;
        await saveBulkJob(job);
      }
    }

    return NextResponse.json({
      erp: {
        available: erp.available,
        configured: erp.configured,
        printDescriptionField: erp.printDescriptionField,
      },
      ...summary,
    });
  } catch (error) {
    logServerError("sync ERP product details", error);
    return errorResponse("The ERP product details could not be synced.", 500);
  }
}
