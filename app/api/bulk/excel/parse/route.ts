import { NextResponse } from "next/server";
import { errorResponse, logServerError, requireBulkApiUser } from "@/lib/api";
import {
  isSupportedExcelFile,
  parseBarcodeWorkbook,
} from "@/lib/excel-barcode";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

/**
 * Inspects an uploaded Excel/CSV workbook and returns its sheets and columns so
 * the user can pick which column holds the barcode numbers when the file has
 * more than one column.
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

  try {
    const parsed = parseBarcodeWorkbook(buffer, file.name);
    return NextResponse.json({
      fileName: file.name,
      sheets: parsed.sheets,
      suggestedSheetName: parsed.suggestedSheetName,
      suggestedColumnIndex: parsed.suggestedColumnIndex,
    });
  } catch (error) {
    logServerError("parse barcode workbook", error);
    return errorResponse(
      error instanceof Error ? error.message : "The Excel file could not be read.",
      400,
      { code: "excel_parse_failed" },
    );
  }
}
