import { NextResponse } from "next/server";
import {
  errorResponse,
  firstIssue,
  logServerError,
  readJson,
  requireBulkApiUser
} from "@/lib/api";
import { applyExcelBatchControl } from "@/lib/excel-jobs";
import { bulkJobControlSchema } from "@/lib/schemas";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ batchId: string }> };

/**
 * Batch-wide STOP / RESUME / CANCEL / upload mode. Applied to every child job
 * of the Excel batch with the same semantics as the single-job control route.
 */
export async function POST(request: Request, { params }: RouteContext) {
  const auth = await requireBulkApiUser();
  if (auth.response) return auth.response;
  const { batchId } = await params;

  const parsed = bulkJobControlSchema.safeParse(await readJson(request));
  if (!parsed.success) return errorResponse(firstIssue(parsed.error), 400);

  try {
    const result = await applyExcelBatchControl(auth.userId, batchId, parsed.data);
    if (!result.ok) {
      return errorResponse(result.error, result.status, {
        ...(result.code ? { code: result.code } : {}),
      });
    }
    return NextResponse.json({
      ok: true,
      jobs: result.jobs,
      message: result.message,
      ...(result.note ? { note: result.note } : {}),
    });
  } catch (error) {
    logServerError("excel batch control", error);
    return errorResponse("The batch control could not be applied.", 500);
  }
}
