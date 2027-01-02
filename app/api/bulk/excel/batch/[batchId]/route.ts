import { NextResponse } from "next/server";
import { errorResponse, logServerError, requireBulkApiUser } from "@/lib/api";
import {
  batchItemEntries,
  listExcelBatchJobs,
  summarizeExcelBatch,
} from "@/lib/excel-jobs";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ batchId: string }> };

/** Live batch state: summary, child jobs and flattened product items. */
export async function GET(_request: Request, { params }: RouteContext) {
  const auth = await requireBulkApiUser();
  if (auth.response) return auth.response;
  const { batchId } = await params;

  try {
    const jobs = await listExcelBatchJobs(auth.userId, batchId);
    if (jobs.length === 0) return errorResponse("Excel batch not found.", 404);
    const items = batchItemEntries(jobs).map(({ job, item }, index) => ({
      jobId: job.id,
      serial: index + 1,
      item,
    }));
    return NextResponse.json({
      batchId,
      summary: summarizeExcelBatch(jobs),
      jobs,
      items,
    });
  } catch (error) {
    logServerError("read excel batch", error);
    return errorResponse("The Excel batch could not be loaded.", 500);
  }
}
