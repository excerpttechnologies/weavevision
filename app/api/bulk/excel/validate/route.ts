import { NextResponse } from "next/server";
import { errorResponse, logServerError, requireBulkApiUser } from "@/lib/api";
import { validateBarcodes } from "@/lib/barcode-catalog";
import {
  extractBarcodesFromWorkbook,
  isSupportedExcelFile,
} from "@/lib/excel-barcode";

export const runtime = "nodejs";
export const maxDuration = 300;

const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

function parseColumnIndex(raw: FormDataEntryValue | null): number | undefined {
  if (typeof raw !== "string" || raw.trim() === "") return undefined;
  const value = Number.parseInt(raw, 10);
  if (!Number.isInteger(value) || value < 0 || value > 60) return undefined;
  return value;
}

/**
 * Extracts barcodes from the uploaded workbook and validates every barcode
 * against Cloudflare R2 and the read-only ERP before any paid work starts.
 */
export async function POST(request: Request) {
  const auth = await requireBulkApiUser();
  if (auth.response) return auth.response;

  let form: FormData | null = null;
  try {
    form = await request.formData();
  } catch {
    form = null;
  }
  const file = form?.get("file");
  if (!(file instanceof File)) {
    return errorResponse("Upload an Excel (.xlsx, .xls) or CSV file.", 400, { code: "file_required" });
  }
  if (!isSupportedExcelFile(file.name)) {
    return errorResponse("Only .xlsx, .xls and .csv files are supported.", 400, {
      code: "unsupported_file",
    });
  }
  const buffer = Buffer.from(await file.arrayBuffer());
  if (buffer.byteLength === 0) {
    return errorResponse("The uploaded file is empty.", 400, { code: "empty_file" });
  }
  if (buffer.byteLength > MAX_UPLOAD_BYTES) {
    return errorResponse("The uploaded file is larger than 20 MB. Split it into smaller files.", 413, {
      code: "file_too_large",
    });
  }

  const sheetNameRaw = form?.get("sheetName");
  const sheetName =
    typeof sheetNameRaw === "string" && sheetNameRaw.trim() !== ""
      ? sheetNameRaw.trim()
      : undefined;
  const columnIndex = parseColumnIndex(form?.get("columnIndex") ?? null);
  const allowMissingRaw = form?.get("allowMissingErpFallback");
  const allowMissingErpFallback = allowMissingRaw === "true" || allowMissingRaw === "1";

  try {
    const extracted = extractBarcodesFromWorkbook(buffer, file.name, {
      sheetName,
      columnIndex,
    });
    if (extracted.rows.length === 0) {
      return errorResponse(
        "No barcode values were found in the selected column. Check the column selection and try again.",
        400,
        {
          code: "no_barcodes_found",
          extraction: {
            fileName: extracted.fileName,
            sheetName: extracted.sheetName,
            columnIndex: extracted.columnIndex,
            columnLabel: extracted.columnLabel,
            totalExcelRows: extracted.totalExcelRows,
            emptyRows: extracted.emptyRows,
          },
        },
      );
    }

    const validation = await validateBarcodes(
      auth.userId,
      extracted.rows.map((row) => ({ barcode: row.barcode, rowNumber: row.rowNumber })),
      {
        allowMissingErpFallback,
        totalExcelRows: extracted.totalExcelRows,
        duplicateRowCount: extracted.duplicateRowCount,
        duplicateBarcodeCount: extracted.duplicateBarcodeCount,
      },
    );

    return NextResponse.json({
      fileName: extracted.fileName,
      sheetName: extracted.sheetName,
      columnIndex: extracted.columnIndex,
      columnLabel: extracted.columnLabel,
      headerRowIndex: extracted.headerRowIndex,
      extraction: {
        totalExcelRows: extracted.totalExcelRows,
        emptyRows: extracted.emptyRows,
        uniqueBarcodes: extracted.uniqueBarcodes.length,
        duplicateRowCount: extracted.duplicateRowCount,
        duplicateBarcodeCount: extracted.duplicateBarcodeCount,
        duplicates: extracted.duplicates,
      },
      rows: validation.rows,
      summary: validation.summary,
      r2Configured: validation.r2Configured,
      erp: validation.erp,
      allowMissingErpFallback,
    });
  } catch (error) {
    logServerError("validate barcode workbook", error);
    return errorResponse(
      error instanceof Error ? error.message : "The barcodes could not be validated.",
      400,
      { code: "excel_validate_failed" },
    );
  }
}
