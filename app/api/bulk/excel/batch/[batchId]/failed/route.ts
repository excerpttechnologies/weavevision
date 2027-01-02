import { errorResponse, logServerError, requireBulkApiUser } from "@/lib/api";
import { slugifyFileName } from "@/lib/bulk";
import { buildFailedBarcodeWorkbook } from "@/lib/excel-barcode";
import {
  buildBatchFailedRows,
  listExcelBatchJobs,
  summarizeExcelBatch,
} from "@/lib/excel-jobs";

export const runtime = "nodejs";
export const maxDuration = 120;

type RouteContext = { params: Promise<{ batchId: string }> };

/** Workbook listing failed / blocked barcodes with reasons for follow-up. */
export async function GET(_request: Request, { params }: RouteContext) {
  const auth = await requireBulkApiUser();
  if (auth.response) return auth.response;
  const { batchId } = await params;

  try {
    const jobs = await listExcelBatchJobs(auth.userId, batchId);
    if (jobs.length === 0) return errorResponse("Excel batch not found.", 404);
    const summary = summarizeExcelBatch(jobs);
    const rows = buildBatchFailedRows(jobs);
    const buffer = buildFailedBarcodeWorkbook(rows);
    const filename = `weavevision-failed-barcodes-${slugifyFileName(summary.name, "batch")}-${batchId.slice(-8)}.xlsx`;
    return new Response(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Content-Length": String(buffer.byteLength),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    logServerError("excel batch failed list", error);
    return errorResponse("The failed barcode list could not be created.", 500);
  }
}
