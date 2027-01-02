import * as XLSX from "xlsx";

/**
 * Excel / CSV barcode import helpers for the Bulk Catalog module.
 *
 * - Accepts .xlsx, .xls and .csv files.
 * - Detects the barcode column through common header aliases and lets the user
 *   override the column when the sheet has multiple columns.
 * - Trims whitespace, uppercases barcode values, preserves leading zeros and
 *   removes duplicates while keeping the original first occurrence.
 */

export const MAX_EXCEL_ROWS = 20_000;
export const MAX_EXCEL_COLUMNS = 60;

const BARCODE_HEADER_ALIASES = new Set([
  "barcode",
  "barcodes",
  "barcodeno",
  "barcodenumber",
  "barcodenos",
  "barcodenumbers",
  "barcodevalue",
]);

export function normalizeHeaderKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

export function isBarcodeHeader(value: string): boolean {
  const key = normalizeHeaderKey(value);
  return key !== "" && BARCODE_HEADER_ALIASES.has(key);
}

/** Trims, removes invisible characters / inner spaces and uppercases a barcode. */
export function normalizeExcelBarcode(value: string): string {
  return value
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .trim()
    .replace(/\s+/g, "")
    .toUpperCase();
}

export type BarcodeColumnOption = {
  index: number;
  /** Distinct display label, e.g. the header text or "Column 3". */
  label: string;
  /** Raw header cell text (empty when the sheet has no header). */
  header: string;
  /** Up to three non-empty example values found in this column. */
  samples: string[];
  isBarcodeHeader: boolean;
};

export type BarcodeSheetInfo = {
  name: string;
  headerRowIndex: number;
  columns: BarcodeColumnOption[];
  suggestedColumnIndex: number;
  dataRowCount: number;
};

export type ParsedBarcodeWorkbook = {
  fileName: string;
  sheets: BarcodeSheetInfo[];
  suggestedSheetName: string;
  suggestedColumnIndex: number;
};

export type ExtractedBarcodeRow = {
  /** 1-based row number in the original sheet. */
  rowNumber: number;
  raw: string;
  barcode: string;
};

export type DuplicateBarcode = {
  barcode: string;
  count: number;
  rowNumbers: number[];
};

export type ExtractedBarcodes = {
  fileName: string;
  sheetName: string;
  columnIndex: number;
  columnLabel: string;
  headerRowIndex: number;
  /** Every non-empty data row after the header. */
  totalExcelRows: number;
  /** Unique valid barcodes with the first row where each appeared. */
  rows: ExtractedBarcodeRow[];
  uniqueBarcodes: string[];
  duplicates: DuplicateBarcode[];
  /** Number of distinct barcodes that appeared more than once. */
  duplicateBarcodeCount: number;
  /** Number of extra duplicate rows that were removed. */
  duplicateRowCount: number;
  /** Rows where the selected barcode column was empty. */
  emptyRows: number;
};

type SheetGrid = {
  name: string;
  rows: string[][];
};

type ReadOptions = {
  sheetName?: string;
  columnIndex?: number;
};

function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).replace(/\u00a0/g, " ").trim();
}

function readSheetGrids(buffer: Buffer, fileName: string): SheetGrid[] {
  if (!buffer || buffer.length === 0) {
    throw new Error("The uploaded file is empty.");
  }
  const isCsv = /\.csv$/i.test(fileName);
  let workbook: XLSX.WorkBook;
  if (isCsv) {
    let text = buffer.toString("utf8");
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    // raw: true keeps text cells exactly as written, so leading zeros survive.
    workbook = XLSX.read(text, { type: "string", raw: true });
  } else {
    workbook = XLSX.read(buffer, { type: "buffer" });
  }

  const sheets: SheetGrid[] = [];
  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name];
    if (!sheet) continue;
    const raw = XLSX.utils.sheet_to_json(sheet, {
      header: 1,
      raw: false,
      defval: "",
      blankrows: true,
    }) as unknown[][];
    const rows = raw.map((row) => {
      if (!Array.isArray(row)) return [] as string[];
      return row.slice(0, MAX_EXCEL_COLUMNS).map(cellText);
    });
    sheets.push({ name, rows });
  }
  if (sheets.length === 0) {
    throw new Error("No readable worksheet was found in the uploaded file.");
  }
  return sheets;
}

function isBlankRow(row: string[] | undefined): boolean {
  if (!row) return true;
  return row.every((cell) => !cell.trim());
}

function findHeaderRowIndex(rows: string[][]): number {
  const limit = Math.min(rows.length, 15);
  for (let index = 0; index < limit; index += 1) {
    const row = rows[index];
    if (isBlankRow(row)) continue;
    if (row.some((cell) => isBarcodeHeader(cell))) return index;
  }
  for (let index = 0; index < rows.length; index += 1) {
    if (!isBlankRow(rows[index])) return index;
  }
  return -1;
}

function columnWidth(rows: string[][], headerRowIndex: number): number {
  let max = 0;
  for (let index = headerRowIndex; index < rows.length; index += 1) {
    max = Math.max(max, rows[index]?.length ?? 0);
  }
  return Math.min(max, MAX_EXCEL_COLUMNS);
}

function cellAt(row: string[] | undefined, index: number): string {
  if (!row) return "";
  return (row[index] ?? "").trim();
}

function buildSheetInfo(grid: SheetGrid): BarcodeSheetInfo | null {
  const headerRowIndex = findHeaderRowIndex(grid.rows);
  if (headerRowIndex < 0) return null;
  const headerRow = grid.rows[headerRowIndex] ?? [];
  const width = columnWidth(grid.rows, headerRowIndex);
  if (width === 0) return null;

  const seenLabels = new Map<string, number>();
  const columns: BarcodeColumnOption[] = [];
  let suggestedColumnIndex = -1;

  for (let index = 0; index < width; index += 1) {
    const header = cellAt(headerRow, index);
    const samples: string[] = [];
    for (let rowIndex = headerRowIndex + 1; rowIndex < grid.rows.length && samples.length < 3; rowIndex += 1) {
      const value = cellAt(grid.rows[rowIndex], index);
      if (value) samples.push(value);
    }
    // Skip completely empty columns (no header and no values).
    if (!header && samples.length === 0) continue;

    const baseLabel = header || `Column ${index + 1}`;
    const seen = seenLabels.get(baseLabel) ?? 0;
    seenLabels.set(baseLabel, seen + 1);
    const label = seen === 0 ? baseLabel : `${baseLabel} (${seen + 1})`;
    const matchesHeader = isBarcodeHeader(header);
    if (matchesHeader && suggestedColumnIndex < 0) suggestedColumnIndex = index;
    columns.push({ index, label, header, samples, isBarcodeHeader: matchesHeader });
  }

  if (columns.length === 0) return null;
  if (suggestedColumnIndex < 0) {
    suggestedColumnIndex = columns.find((column) => column.samples.length > 0)?.index ?? columns[0].index;
  }

  let dataRowCount = 0;
  for (let rowIndex = headerRowIndex + 1; rowIndex < grid.rows.length; rowIndex += 1) {
    if (!isBlankRow(grid.rows[rowIndex])) dataRowCount += 1;
  }

  return {
    name: grid.name,
    headerRowIndex,
    columns,
    suggestedColumnIndex,
    dataRowCount,
  };
}

/** Reads workbook metadata (sheets, columns and suggested barcode column). */
export function parseBarcodeWorkbook(buffer: Buffer, fileName: string): ParsedBarcodeWorkbook {
  const grids = readSheetGrids(buffer, fileName);
  const sheets: BarcodeSheetInfo[] = [];
  for (const grid of grids) {
    const info = buildSheetInfo(grid);
    if (info) sheets.push(info);
  }
  if (sheets.length === 0) {
    throw new Error("The uploaded file does not contain any readable rows.");
  }
  const firstWithData =
    sheets.find((sheet) => sheet.columns.some((column) => column.isBarcodeHeader) && sheet.dataRowCount > 0) ??
    sheets.find((sheet) => sheet.dataRowCount > 0) ??
    sheets[0];
  return {
    fileName,
    sheets,
    suggestedSheetName: firstWithData.name,
    suggestedColumnIndex: firstWithData.suggestedColumnIndex,
  };
}

function resolveSheet(grids: SheetGrid[], sheetName?: string): SheetGrid {
  if (sheetName) {
    const found = grids.find((grid) => grid.name === sheetName);
    if (!found) throw new Error(`Worksheet "${sheetName}" was not found in the uploaded file.`);
    return found;
  }
  return grids[0];
}

/** Extracts, normalizes and de-duplicates barcodes from one sheet/column. */
export function extractBarcodesFromWorkbook(
  buffer: Buffer,
  fileName: string,
  options: ReadOptions = {},
): ExtractedBarcodes {
  const grids = readSheetGrids(buffer, fileName);
  let grid = resolveSheet(grids, options.sheetName);

  // Prefer a sheet that actually has rows when no explicit sheet was chosen.
  if (!options.sheetName) {
    const withData = grids.find((candidate) => {
      const info = buildSheetInfo(candidate);
      return info !== null && info.dataRowCount > 0;
    });
    if (withData) grid = withData;
  }

  const info = buildSheetInfo(grid);
  if (!info) throw new Error("The selected worksheet does not contain any readable rows.");

  const requestedColumn = options.columnIndex;
  let columnIndex = info.suggestedColumnIndex;
  if (typeof requestedColumn === "number" && Number.isInteger(requestedColumn) && requestedColumn >= 0) {
    if (!info.columns.some((column) => column.index === requestedColumn)) {
      throw new Error("The selected barcode column was not found in the worksheet.");
    }
    columnIndex = requestedColumn;
  }
  const column = info.columns.find((entry) => entry.index === columnIndex) ?? info.columns[0];
  columnIndex = column.index;

  const rows: ExtractedBarcodeRow[] = [];
  const byBarcode = new Map<string, { rowNumber: number; raw: string; rowNumbers: number[] }>();
  let totalExcelRows = 0;
  let emptyRows = 0;

  for (let rowIndex = info.headerRowIndex + 1; rowIndex < grid.rows.length; rowIndex += 1) {
    const row = grid.rows[rowIndex];
    if (isBlankRow(row)) continue;
    totalExcelRows += 1;
    const raw = cellAt(row, columnIndex);
    const barcode = normalizeExcelBarcode(raw);
    if (!barcode) {
      emptyRows += 1;
      continue;
    }
    const existing = byBarcode.get(barcode);
    if (existing) {
      existing.rowNumbers.push(rowIndex + 1);
      continue;
    }
    const entry = { rowNumber: rowIndex + 1, raw, barcode, rowNumbers: [rowIndex + 1] };
    byBarcode.set(barcode, entry);
    rows.push({ rowNumber: entry.rowNumber, raw, barcode });
  }

  const duplicates: DuplicateBarcode[] = [];
  let duplicateRowCount = 0;
  for (const [barcode, entry] of byBarcode) {
    if (entry.rowNumbers.length > 1) {
      duplicates.push({ barcode, count: entry.rowNumbers.length, rowNumbers: entry.rowNumbers });
      duplicateRowCount += entry.rowNumbers.length - 1;
    }
  }

  return {
    fileName,
    sheetName: grid.name,
    columnIndex,
    columnLabel: column.label,
    headerRowIndex: info.headerRowIndex,
    totalExcelRows,
    rows,
    uniqueBarcodes: rows.map((row) => row.barcode),
    duplicates,
    duplicateBarcodeCount: duplicates.length,
    duplicateRowCount,
    emptyRows,
  };
}

function toXlsxBuffer(sheet: XLSX.WorkSheet, sheetName: string): Buffer {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, sheetName.slice(0, 31) || "Sheet1");
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

export const SAMPLE_BARCODES = [
  "6A1234",
  "7A3768",
  "8A1235",
  "9A2456",
  "10A3664",
  "11A1833",
  "12A1456",
];

/** Downloadable sample Excel workbook with a single "Barcode" column. */
export function buildSampleBarcodeTemplate(): Buffer {
  const sheet = XLSX.utils.aoa_to_sheet([["Barcode"], ...SAMPLE_BARCODES.map((value) => [value])]);
  if (!sheet["!cols"]) sheet["!cols"] = [];
  sheet["!cols"] = [{ wch: 20 }];
  return toXlsxBuffer(sheet, "Barcodes");
}

export const GENERATION_REPORT_COLUMNS = [
  "Barcode",
  "Print Description",
  "Original Image URL",
  "Generated Image URL",
  "Status",
  "Quality Score",
  "Cost",
  "Error",
] as const;

export type GenerationReportRow = {
  barcode: string;
  printDescription: string;
  originalImageUrl: string;
  generatedImageUrl: string;
  status: string;
  qualityScore: string;
  cost: string;
  error: string;
};

/** Generation report workbook (Barcode | Print Description | ... | Error). */
export function buildGenerationReportWorkbook(rows: GenerationReportRow[]): Buffer {
  const grid: string[][] = [
    [...GENERATION_REPORT_COLUMNS],
    ...rows.map((row) => [
      row.barcode,
      row.printDescription,
      row.originalImageUrl,
      row.generatedImageUrl,
      row.status,
      row.qualityScore,
      row.cost,
      row.error,
    ]),
  ];
  const sheet = XLSX.utils.aoa_to_sheet(grid);
  // Keep barcode cells as text so Excel never strips leading zeros or reformats them.
  sheet["!cols"] = [
    { wch: 16 },
    { wch: 48 },
    { wch: 60 },
    { wch: 60 },
    { wch: 18 },
    { wch: 14 },
    { wch: 12 },
    { wch: 48 },
  ];
  return toXlsxBuffer(sheet, "Generation Report");
}

export const FAILED_BARCODE_COLUMNS = [
  "Barcode",
  "Print Description",
  "Status",
  "Error",
  "R2 Status",
  "ERP Status",
] as const;

export type FailedBarcodeRow = {
  barcode: string;
  printDescription: string;
  status: string;
  error: string;
  r2Status: string;
  erpStatus: string;
};

/** Failed / blocked barcode list workbook for follow-up. */
export function buildFailedBarcodeWorkbook(rows: FailedBarcodeRow[]): Buffer {
  const grid: string[][] = [
    [...FAILED_BARCODE_COLUMNS],
    ...rows.map((row) => [
      row.barcode,
      row.printDescription,
      row.status,
      row.error,
      row.r2Status,
      row.erpStatus,
    ]),
  ];
  const sheet = XLSX.utils.aoa_to_sheet(grid);
  sheet["!cols"] = [{ wch: 16 }, { wch: 48 }, { wch: 20 }, { wch: 60 }, { wch: 16 }, { wch: 22 }];
  return toXlsxBuffer(sheet, "Failed Barcodes");
}

export function isSupportedExcelFile(fileName: string): boolean {
  return /\.(xlsx|xls|csv)$/i.test(fileName);
}
