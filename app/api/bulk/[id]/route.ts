import { NextResponse } from "next/server";
import { errorResponse, logServerError, requireApiUser } from "@/lib/api";
import { getBulkJob } from "@/lib/store";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: RouteContext) {
  const auth = await requireApiUser();
  if (auth.response) return auth.response;
  const { id } = await params;
  try {
    const job = await getBulkJob(id, auth.userId);
    if (!job) return errorResponse("Bulk job not found.", 404);
    return NextResponse.json({ job });
  } catch (error) {
    logServerError("read bulk job", error);
    return errorResponse("The bulk job could not be loaded.", 500);
  }
}
