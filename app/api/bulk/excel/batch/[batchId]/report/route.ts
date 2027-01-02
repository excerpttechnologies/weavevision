import { errorResponse, logServerError, requireBulkApiUser } from "@/lib/api";
import { slugifyFileName } from "@/lib/bulk";
import { buildGenerationReportWorkbook } from "@/lib/excel-barcode";
import {
  buildBatchReportRows,
  listExcelBatchJobs,
  summarizeExcelBatch,
} from "@/lib/excel-jobs";

export const runtime = "nodejs";
export const maxDuration = 120;

type RouteContext = { params: Promise<{ batchId: string }> };

/** Generation report workbook for the whole Excel batch. */
export async function GET(_request: Request, { params }: RouteContext) {
  const auth = await requireBulkApiUser();
  if (auth.response) return auth.response;
  const { batchId } = await params;

  try {
    const jobs = await listExcelBatchJobs(auth.userId, batchId);
    if (jobs.length === 0) return errorResponse("Excel batch not found.", 404);
    const summary = summarizeExcelBatch(jobs);
    const rows = buildBatchReportRows(jobs);
    const buffer = buildGenerationReportWorkbook(rows);
    const filename = `weavevision-generation-report-${slugifyFileName(summary.name, "batch")}-${batchId.slice(-8)}.xlsx`;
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
    logServerError("excel batch report", error);
    return errorResponse("The generation report could not be created.", 500);
  }
}
