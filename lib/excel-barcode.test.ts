import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as XLSX from "xlsx";
import {
  FAILED_BARCODE_COLUMNS,
  GENERATION_REPORT_COLUMNS,
  SAMPLE_BARCODES,
  buildFailedBarcodeWorkbook,
  buildGenerationReportWorkbook,
  buildSampleBarcodeTemplate,
  extractBarcodesFromWorkbook,
  isBarcodeHeader,
  isSupportedExcelFile,
  normalizeExcelBarcode,
  normalizeHeaderKey,
  parseBarcodeWorkbook,
} from "./excel-barcode";
import type { BarcodeValidationDeps, BarcodeValidationResult } from "./barcode-catalog";
import type { ErpCatalogStatus, ErpResolution } from "./erp";
import type { BulkJobRecord, CatalogProductRecord } from "./types";

/**
 * Tests for the Excel barcode import pipeline:
 * - header alias detection, trimming / uppercasing, leading-zero preservation,
 *   duplicate removal, sheet/column selection
 * - barcode -> R2 folder detection and exact barcode image matching
 * - pre-generation validation against injected R2 / ERP dependencies
 * - generation report and failed barcode workbooks
 *
 * App modules that touch the studio database resolve their data directory from
 * process.cwd() on import, so the suite switches to an isolated temp directory
 * before dynamically importing them (same pattern as lib/bulk-review.test.ts).
 */

let passed = 0;

async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    passed += 1;
  } catch (error) {
    console.error(`FAILED: ${name}`);
    throw error;
  }
}

function buildWorkbook(sheets: { name: string; rows: unknown[][] }[]): Buffer {
  const book = XLSX.utils.book_new();
  for (const sheet of sheets) {
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(sheet.rows), sheet.name);
  }
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

function readWorkbookRows(buffer: Buffer): string[][] {
  const book = XLSX.read(buffer, { type: "buffer" });
  const sheet = book.Sheets[book.SheetNames[0]];
  return XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: "" }) as string[][];
}

async function runSuite(): Promise<void> {
  const automation = await import("./catalog-automation");
  const catalog = await import("./barcode-catalog");

  const {
    ERP_MATCH_CODES,
    barcodeImageKeys,
    barcodeR2Folder,
    excelOutputPrefix,
    isBarcodeImageKey,
    offlineErpGate,
  } = automation;
  const { validateBarcodes } = catalog;

  // ── Excel parsing ────────────────────────────────────────────────────────

  await test("detects barcode header aliases case- and punctuation-insensitively", () => {
    for (const alias of ["Barcode", "Barcode No", "Barcode Number", "barcodeNo", " barcode_no. ", "BARCODE NUMBERS"]) {
      assert.equal(isBarcodeHeader(alias), true, `expected "${alias}" to be a barcode header`);
    }
    for (const other of ["Print Description", "Item Code", "Qty", "", "Barcode Color"]) {
      assert.equal(isBarcodeHeader(other), false, `expected "${other}" not to be a barcode header`);
    }
    assert.equal(normalizeHeaderKey("Barcode No."), "barcodeno");
  });

  await test("normalizes barcode values while preserving leading zeros", () => {
    assert.equal(normalizeExcelBarcode("  12a1456 "), "12A1456");
    assert.equal(normalizeExcelBarcode("\u200B6A 1234\uFEFF"), "6A1234");
    assert.equal(normalizeExcelBarcode("0012a1456"), "0012A1456");
    assert.equal(normalizeExcelBarcode("   "), "");
  });

  await test("CSV import trims, uppercases, dedupes and keeps leading zeros", () => {
    const csv = [
      "Barcode No,Print Description",
      "12A1456,Blue cotton saree",
      "  12a1456 ,Blue cotton saree",
      "0006A1234,Red silk saree",
      "6A1234,Red silk saree",
      ",Missing barcode",
      "7A3768,Green saree",
    ].join("\r\n");
    const result = extractBarcodesFromWorkbook(Buffer.from(csv, "utf8"), "barcodes.csv");

    assert.equal(result.columnLabel, "Barcode No");
    assert.equal(result.columnIndex, 0);
    assert.equal(result.totalExcelRows, 6);
    assert.equal(result.emptyRows, 1);
    assert.deepEqual(result.uniqueBarcodes, ["12A1456", "0006A1234", "6A1234", "7A3768"]);
    assert.equal(result.rows[0].rowNumber, 2);
    assert.equal(result.rows[0].barcode, "12A1456");
    assert.equal(result.duplicateBarcodeCount, 1);
    assert.equal(result.duplicateRowCount, 1);
    assert.deepEqual(result.duplicates, [
      { barcode: "12A1456", count: 2, rowNumbers: [2, 3] },
    ]);
  });

  await test("xlsx import supports multi-column sheets and manual column override", () => {
    const buffer = buildWorkbook([
      {
        name: "Catalog",
        rows: [
          ["Print Description", "Barcode No", "Qty"],
          ["Blue cotton saree", "12A1456", "1"],
          ["Red silk saree", "6A1234", "2"],
        ],
      },
    ]);

    const parsed = parseBarcodeWorkbook(buffer, "catalog.xlsx");
    assert.equal(parsed.suggestedSheetName, "Catalog");
    assert.equal(parsed.suggestedColumnIndex, 1);
    const sheet = parsed.sheets[0];
    assert.deepEqual(
      sheet.columns.map((column) => ({ label: column.label, isBarcode: column.isBarcodeHeader })),
      [
        { label: "Print Description", isBarcode: false },
        { label: "Barcode No", isBarcode: true },
        { label: "Qty", isBarcode: false },
      ],
    );
    assert.equal(sheet.dataRowCount, 2);

    const auto = extractBarcodesFromWorkbook(buffer, "catalog.xlsx", { sheetName: "Catalog" });
    assert.deepEqual(auto.uniqueBarcodes, ["12A1456", "6A1234"]);

    // Overriding to the description column demonstrates user-controlled selection.
    const overridden = extractBarcodesFromWorkbook(buffer, "catalog.xlsx", {
      sheetName: "Catalog",
      columnIndex: 0,
    });
    assert.equal(overridden.columnIndex, 0);
    assert.deepEqual(overridden.uniqueBarcodes, ["BLUECOTTONSAREE", "REDSILKSAREE"]);
  });

  await test("multi-sheet workbooks pick the first sheet with barcodes and honor explicit selection", () => {
    const buffer = buildWorkbook([
      { name: "Cover", rows: [["Instructions"]] },
      {
        name: "Barcodes",
        rows: [
          ["Barcode"],
          ["9A2456"],
          ["10A3664"],
        ],
      },
    ]);

    const parsed = parseBarcodeWorkbook(buffer, "multi.xlsx");
    assert.equal(parsed.suggestedSheetName, "Barcodes");

    const extracted = extractBarcodesFromWorkbook(buffer, "multi.xlsx");
    assert.equal(extracted.sheetName, "Barcodes");
    assert.deepEqual(extracted.uniqueBarcodes, ["9A2456", "10A3664"]);

    const cover = extractBarcodesFromWorkbook(buffer, "multi.xlsx", { sheetName: "Cover" });
    assert.equal(cover.totalExcelRows, 0);
    assert.deepEqual(cover.uniqueBarcodes, []);

    assert.throws(
      () => extractBarcodesFromWorkbook(buffer, "multi.xlsx", { sheetName: "Missing" }),
      /not found/i,
    );
  });

  await test("sample template round-trips to the documented barcode series", () => {
    const buffer = buildSampleBarcodeTemplate();
    const parsed = parseBarcodeWorkbook(buffer, "barcode-template.xlsx");
    assert.deepEqual(
      parsed.sheets[0].columns.map((column) => column.label),
      ["Barcode"],
    );
    const extracted = extractBarcodesFromWorkbook(buffer, "barcode-template.xlsx");
    assert.deepEqual(extracted.uniqueBarcodes, SAMPLE_BARCODES);
    assert.equal(extracted.duplicateRowCount, 0);
  });

  await test("validates file extensions and empty uploads", () => {
    assert.equal(isSupportedExcelFile("barcodes.xlsx"), true);
    assert.equal(isSupportedExcelFile("barcodes.XLS"), true);
    assert.equal(isSupportedExcelFile("barcodes.csv"), true);
    assert.equal(isSupportedExcelFile("barcodes.txt"), false);
    assert.equal(isSupportedExcelFile("barcodes.pdf"), false);
    assert.throws(() => extractBarcodesFromWorkbook(Buffer.alloc(0), "empty.xlsx"), /empty/i);
  });

  await test("unknown column override is rejected", () => {
    const buffer = buildWorkbook([{ name: "Sheet1", rows: [["Barcode"], ["6A1234"]] }]);
    assert.throws(
      () => extractBarcodesFromWorkbook(buffer, "single.xlsx", { columnIndex: 7 }),
      /column was not found/i,
    );
  });

  // ── R2 folder detection & exact image matching ───────────────────────────

  await test("derives the R2 folder from the barcode prefix", () => {
    const cases: [string, string | null][] = [
      ["6A1234", "6A"],
      ["7A3768", "7A"],
      ["8A1235", "8A"],
      ["9A2456", "9A"],
      ["10A3664", "10A"],
      ["11A1833", "11A"],
      ["12A1456", "12A"],
      ["12a1456", "12A"],
      ["B1234", null],
      ["", null],
    ];
    for (const [barcode, folder] of cases) {
      assert.equal(barcodeR2Folder(barcode), folder, `folder for ${barcode}`);
    }
  });

  await test("matches only exact barcode images in the barcode folder", () => {
    const folder = "12A";
    const keys = [
      "images/12A/12A1456.jpg",
      "images/12A/12A1456_1.jpg",
      "images/12A/12A1456_2.webp",
      "images/12A/12A1456_closeup.jpg",
      "images/12A/12A1456 (1).jpg",
      "images/12A/12A1456/extra.jpg",
      "images/12A/12A14560.jpg",
      "images/12A/12A1456A.jpg",
      "images/12A/12A1456.pdf",
      "images/12B/12A1456.jpg",
      "images/12A/other.jpg",
    ];

    const matched = barcodeImageKeys(folder, keys, "12A1456");
    assert.deepEqual(matched, [
      "images/12A/12A1456 (1).jpg",
      "images/12A/12A1456_1.jpg",
      "images/12A/12A1456_2.webp",
      "images/12A/12A1456_closeup.jpg",
      "images/12A/12A1456.jpg",
      "images/12A/12A1456/extra.jpg",
    ]);

    assert.equal(isBarcodeImageKey("images/12A/12A14560.jpg", folder, "12A1456"), false);
    assert.equal(isBarcodeImageKey("images/12A/12A1456A.jpg", folder, "12A1456"), false);
    assert.equal(isBarcodeImageKey("images/12A/../12A1456.jpg", folder, "12A1456"), false);
    assert.equal(isBarcodeImageKey("images/12B/12A1456.jpg", folder, "12A1456"), false);
    assert.equal(isBarcodeImageKey("images/12A/12A1456.jpg", folder, "00"), false);
  });

  await test("generated output prefix is separate from original R2 images", () => {
    assert.equal(excelOutputPrefix("12A", "12a1456"), "ai-generated/catalog/12A/12A1456");
    assert.equal(excelOutputPrefix("6A", "6A1234"), "ai-generated/catalog/6A/6A1234");
    assert.ok(!excelOutputPrefix("12A", "12A1456").startsWith("images/"));
  });

  // ── Pre-generation validation (injected R2 + ERP deps) ───────────────────

  function makeDeps(options: {
    listKeys?: (prefix: string) => Promise<string[]>;
    erpAvailable?: boolean;
    erpLookup?: Map<string, ErpResolution>;
    registry?: CatalogProductRecord[];
    jobs?: BulkJobRecord[];
  } = {}): BarcodeValidationDeps {
    const listings: Record<string, string[]> = {
      "images/6A/": ["images/6A/6A1234.jpg", "images/6A/6A1234_1.jpg"],
      "images/7A/": ["images/7A/7A3768.jpg"],
      "images/12A/": ["images/12A/12A1456.jpg", "images/12A/12A14560.jpg"],
    };
    const erpStatus: ErpCatalogStatus =
      options.erpAvailable === false
        ? {
            configured: false,
            available: false,
            printDescriptionField: null,
            message: "ERP_MONGODB is not configured on the server.",
          }
        : { configured: true, available: true, printDescriptionField: "printDescription" };
    return {
      isR2Configured: () => true,
      listKeys:
        options.listKeys ??
        (async (prefix) => {
          if (prefix === "images/9A/") throw new Error("R2 listing failed for images/9A/");
          return listings[prefix] ?? [];
        }),
      publicUrl: (key) => `https://cdn.test/${key}`,
      erpStatus: async () => erpStatus,
      lookupErp: async () => options.erpLookup ?? new Map<string, ErpResolution>(),
      listRegistry: async () => options.registry ?? [],
      listJobs: async () => options.jobs ?? [],
    };
  }

  const erpLookup = new Map<string, ErpResolution>([
    [
      "12A1456",
      {
        status: "matched",
        matchCode: ERP_MATCH_CODES.matched,
        snapshot: {
          barcodeNo: "12A1456",
          printDescription: "Blue cotton saree",
          itemCode: "ITM-1",
          productCategory: "Saree",
          fingerprint: "fp-12a",
        },
      },
    ],
    [
      "6A1234",
      {
        status: "matched",
        matchCode: ERP_MATCH_CODES.matched,
        snapshot: {
          barcodeNo: "6A1234",
          printDescription: "Red silk saree",
          itemCode: "ITM-2",
          productCategory: "Saree",
          fingerprint: "fp-6a",
        },
      },
    ],
    [
      "8A1235",
      {
        status: "matched",
        matchCode: ERP_MATCH_CODES.matched,
        snapshot: {
          barcodeNo: "8A1235",
          printDescription: "Green linen fabric",
          itemCode: "ITM-3",
          fingerprint: "fp-8a",
        },
      },
    ],
    [
      "9A2456",
      {
        status: "matched",
        matchCode: ERP_MATCH_CODES.matched,
        snapshot: {
          barcodeNo: "9A2456",
          printDescription: "Yellow dupatta",
          itemCode: "ITM-4",
          fingerprint: "fp-9a",
        },
      },
    ],
  ]);

  await test("validation joins R2, ERP, history and duplicate counts", async () => {
    const registry = [
      {
        id: "catalog-1",
        kind: "catalog-product",
        userId: "test-user",
        folder: "12A",
        productKey: "12A1456",
        label: "12A1456",
        imageKeys: ["images/12A/12A1456.jpg"],
        status: "generated",
        generatedImageUrl: "https://cdn.test/ai-generated/catalog/12A/12A1456/main-v1.webp",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ] as CatalogProductRecord[];
    const jobs = [
      {
        id: "job-active",
        name: "Running batch",
        status: "processing",
        items: [{ barcode: "6A1234", status: "processing" }],
      },
    ] as unknown as BulkJobRecord[];

    const result: BarcodeValidationResult = await validateBarcodes(
      "test-user",
      [
        { barcode: "6A1234", rowNumber: 2 },
        { barcode: "12A1456", rowNumber: 3 },
        { barcode: "12a1456", rowNumber: 4 },
        { barcode: "7A3768", rowNumber: 5 },
        { barcode: "8A1235", rowNumber: 6 },
        { barcode: "9A2456", rowNumber: 7 },
        { barcode: "not-a-barcode", rowNumber: 8 },
      ],
      {
        totalExcelRows: 9,
        duplicateRowCount: 2,
        duplicateBarcodeCount: 1,
        deps: makeDeps({ erpLookup, registry, jobs }),
      },
    );

    const byBarcode = new Map(result.rows.map((row) => [row.barcode, row]));
    // Duplicate rows (including lowercase "12a1456") collapse to one unique row.
    assert.equal(result.rows.length, 6);
    assert.deepEqual(
      result.rows.map((row) => row.serial),
      [1, 2, 3, 4, 5, 6],
    );

    const cotton = byBarcode.get("12A1456");
    assert.ok(cotton);
    assert.equal(cotton.folder, "12A");
    assert.equal(cotton.r2Status, "found");
    // 12A14560.jpg must never be counted as a reference image for 12A1456.
    assert.equal(cotton.imageCount, 1);
    assert.equal(cotton.images[0].key, "images/12A/12A1456.jpg");
    assert.equal(cotton.images[0].url, "https://cdn.test/images/12A/12A1456.jpg");
    assert.equal(cotton.erpStatus, "matched");
    assert.equal(cotton.printDescription, "Blue cotton saree");
    assert.equal(cotton.itemCode, "ITM-1");
    assert.equal(cotton.existingStatus, "generated");
    assert.equal(cotton.previouslyGenerated, true);
    assert.equal(cotton.ready, true);
    assert.equal(cotton.issues.length, 0);

    const silk = byBarcode.get("6A1234");
    assert.ok(silk);
    assert.equal(silk.imageCount, 2);
    assert.equal(silk.existingStatus, "in_progress");
    assert.equal(silk.existingJobId, "job-active");
    assert.equal(silk.previouslyGenerated, false);
    assert.equal(silk.ready, true);

    const missingErp = byBarcode.get("7A3768");
    assert.ok(missingErp);
    assert.equal(missingErp.r2Status, "found");
    assert.equal(missingErp.erpStatus, "not_found");
    assert.equal(missingErp.printDescription, "");
    assert.equal(missingErp.ready, false);
    assert.ok(missingErp.issues.some((issue) => /Print Description/i.test(issue)));

    const missingImages = byBarcode.get("8A1235");
    assert.ok(missingImages);
    assert.equal(missingImages.r2Status, "not_found");
    assert.equal(missingImages.imageCount, 0);
    assert.match(missingImages.r2Message ?? "", /images\/8A\//);
    assert.equal(missingImages.erpStatus, "matched");
    assert.equal(missingImages.ready, false);

    const unavailableFolder = byBarcode.get("9A2456");
    assert.ok(unavailableFolder);
    assert.equal(unavailableFolder.r2Status, "r2_unavailable");
    assert.equal(unavailableFolder.ready, false);
    assert.match(unavailableFolder.r2Message ?? "", /listing failed/i);

    const invalid = byBarcode.get("NOT-A-BARCODE");
    assert.ok(invalid);
    assert.equal(invalid.folder, null);
    assert.equal(invalid.r2Status, "invalid_barcode");
    assert.equal(invalid.ready, false);

    assert.deepEqual(result.summary, {
      totalExcelRows: 9,
      uniqueBarcodes: 6,
      duplicateBarcodes: 2,
      duplicateBarcodeCount: 1,
      imagesFound: 3,
      imagesNotFound: 3,
      erpRecordsFound: 4,
      erpRecordsMissing: 2,
      previouslyGenerated: 1,
      readyForGeneration: 2,
    });
    assert.equal(result.r2Configured, true);
    assert.equal(result.erp.available, true);
  });

  await test("allowMissingErpFallback unlocks R2-only rows without fabricating descriptions", async () => {
    const entries = [{ barcode: "7A3768", rowNumber: 2 }];
    const strict = await validateBarcodes("test-user", entries, { deps: makeDeps({ erpLookup }) });
    assert.equal(strict.rows[0].ready, false);
    assert.equal(strict.summary.erpRecordsMissing, 1);
    assert.equal(strict.summary.readyForGeneration, 0);

    const fallback = await validateBarcodes("test-user", entries, {
      allowMissingErpFallback: true,
      deps: makeDeps({ erpLookup }),
    });
    assert.equal(fallback.rows[0].ready, true);
    assert.equal(fallback.rows[0].erpStatus, "not_found");
    assert.equal(fallback.rows[0].printDescription, "");
    assert.equal(fallback.summary.readyForGeneration, 1);
    assert.equal(fallback.summary.erpRecordsMissing, 1);
  });

  await test("ERP unavailable blocks generation even with fallback enabled", async () => {
    const result = await validateBarcodes(
      "test-user",
      [{ barcode: "7A3768", rowNumber: 2 }],
      {
        allowMissingErpFallback: true,
        deps: makeDeps({ erpAvailable: false }),
      },
    );
    assert.equal(result.erp.available, false);
    assert.equal(result.rows[0].erpStatus, "unavailable");
    assert.equal(result.rows[0].r2Status, "found");
    assert.equal(result.rows[0].ready, false);
    assert.equal(result.summary.erpRecordsMissing, 1);
    assert.equal(result.summary.readyForGeneration, 0);
  });

  await test("R2 not configured reports rows as unavailable instead of missing", async () => {
    const deps = makeDeps({ erpLookup });
    deps.isR2Configured = () => false;
    const result = await validateBarcodes("test-user", [{ barcode: "12A1456", rowNumber: 2 }], {
      deps,
    });
    assert.equal(result.r2Configured, false);
    assert.equal(result.rows[0].r2Status, "r2_unavailable");
    assert.equal(result.rows[0].ready, false);
    assert.equal(result.summary.imagesNotFound, 1);
  });

  // ── Offline ERP gate (stored Print Description fallback) ─────────────────

  await test("offline ERP gate keeps generating with the stored Print Description", () => {
    const stored = {
      barcodeNo: "12A1456",
      printDescription: "Blue cotton saree",
      itemCode: "ITM-1",
    };
    const fresh = offlineErpGate({
      barcode: "12A1456",
      erpMatchStatus: "matched",
      stored,
      allowMissingErpFallback: false,
      erpMessage: "The Woven Essence ERP database could not be reached.",
    });
    assert.equal(fresh.erpMatchStatus, "matched");
    assert.equal(fresh.erpMatchCode, ERP_MATCH_CODES.matched);
    assert.equal(fresh.reason, undefined);

    // Rows that failed under the old hard-fail worker carry "unavailable";
    // the stored snapshot restores them to matched so retry can generate.
    const recovered = offlineErpGate({
      barcode: "12A1456",
      erpMatchStatus: "unavailable",
      erpMatchCode: ERP_MATCH_CODES.unavailable,
      stored,
      allowMissingErpFallback: false,
    });
    assert.equal(recovered.erpMatchStatus, "matched");
    assert.equal(recovered.reason, undefined);
  });

  await test("offline ERP gate flags rows without a description instead of fabricating one", () => {
    const blocked = offlineErpGate({
      barcode: "7A3768",
      erpMatchStatus: "not_found",
      stored: undefined,
      allowMissingErpFallback: false,
      erpMessage: "The Woven Essence ERP database could not be reached.",
    });
    assert.equal(blocked.erpMatchStatus, "unavailable");
    assert.equal(blocked.erpMatchCode, ERP_MATCH_CODES.unavailable);
    assert.match(blocked.reason ?? "", /7A3768/);
    assert.match(blocked.reason ?? "", /Retry this product/);

    const fallback = offlineErpGate({
      barcode: "7A3768",
      erpMatchStatus: "not_found",
      stored: undefined,
      allowMissingErpFallback: true,
    });
    assert.equal(fallback.reason, undefined);
    assert.equal(fallback.erpMatchStatus, "not_found");

    const manual = offlineErpGate({
      barcode: "7A3768",
      erpMatchStatus: "unavailable",
      stored: undefined,
      manualDescription: "Handwritten green saree",
      allowMissingErpFallback: false,
    });
    assert.equal(manual.reason, undefined);
    assert.equal(manual.erpMatchStatus, "manual");

    const conflict = offlineErpGate({
      barcode: "8A1235",
      erpMatchStatus: "conflict",
      stored: { barcodeNo: "8A1235", printDescription: "Green linen fabric" },
      allowMissingErpFallback: true,
    });
    assert.equal(conflict.erpMatchStatus, "conflict");
    assert.match(conflict.reason ?? "", /conflicting ERP records/i);
  });

  // ── Export workbooks ──────────────────────────────────────────────────────

  await test("generation report workbook keeps the required columns and leading zeros", () => {
    const buffer = buildGenerationReportWorkbook([
      {
        barcode: "0012A1456",
        printDescription: "Blue cotton saree",
        originalImageUrl: "https://cdn.test/images/12A/12A1456.jpg",
        generatedImageUrl: "https://cdn.test/ai-generated/catalog/12A/0012A1456/main-v1.webp",
        status: "Generated",
        qualityScore: "0.92",
        cost: "$0.0400",
        error: "",
      },
      {
        barcode: "7A3768",
        printDescription: "",
        originalImageUrl: "https://cdn.test/images/7A/7A3768.jpg",
        generatedImageUrl: "",
        status: "Failed",
        qualityScore: "",
        cost: "$0.0000",
        error: "Provider timeout",
      },
    ]);
    const rows = readWorkbookRows(buffer);
    assert.deepEqual(rows[0], [...GENERATION_REPORT_COLUMNS]);
    assert.deepEqual(rows[1], [
      "0012A1456",
      "Blue cotton saree",
      "https://cdn.test/images/12A/12A1456.jpg",
      "https://cdn.test/ai-generated/catalog/12A/0012A1456/main-v1.webp",
      "Generated",
      "0.92",
      "$0.0400",
      "",
    ]);
    assert.equal(rows[2][0], "7A3768");
    assert.equal(rows[2][7], "Provider timeout");
  });

  await test("failed barcode workbook lists status, error, R2 and ERP states", () => {
    const buffer = buildFailedBarcodeWorkbook([
      {
        barcode: "8A1235",
        printDescription: "Green linen fabric",
        status: "Queued",
        error: "No reference images found in images/8A/ for barcode 8A1235.",
        r2Status: "Images not found",
        erpStatus: "ERP matched",
      },
    ]);
    const rows = readWorkbookRows(buffer);
    assert.deepEqual(rows[0], [...FAILED_BARCODE_COLUMNS]);
    assert.deepEqual(rows[1], [
      "8A1235",
      "Green linen fabric",
      "Queued",
      "No reference images found in images/8A/ for barcode 8A1235.",
      "Images not found",
      "ERP matched",
    ]);
  });
}

async function main(): Promise<void> {
  const originalCwd = process.cwd();
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "weavevision-excel-test-"));
  process.chdir(tempDir);
  delete process.env.MONGODB_URI;
  delete process.env.REDIS_URL;
  delete process.env.R2_BUCKET_NAME;
  delete process.env.R2_ACCOUNT_ID;
  delete process.env.R2_ACCESS_KEY_ID;
  delete process.env.R2_SECRET_ACCESS_KEY;
  delete process.env.R2_PUBLIC_BASE_URL;
  delete process.env.ERP_MONGODB;

  let failure: unknown = null;
  try {
    await runSuite();
  } catch (error) {
    failure = error;
  } finally {
    process.chdir(originalCwd);
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Windows can keep a handle briefly; the temp folder is safe to leave behind.
    }
  }

  if (failure) {
    console.error(failure);
    process.exitCode = 1;
    return;
  }
  console.log(`excel barcode tests passed (${passed} checks)`);
}

void main();
