import { NextResponse } from "next/server";
import { errorResponse, logServerError, requireStudioApiUser } from "@/lib/api";
import { listTemplates, restoreDefaultTemplates } from "@/lib/store";

export const runtime = "nodejs";

export async function POST() {
  const auth = await requireStudioApiUser();
  if (auth.response) return auth.response;
  try {
    await restoreDefaultTemplates();
    return NextResponse.json({ templates: await listTemplates() });
  } catch (error) {
    logServerError("restore templates", error);
    return errorResponse("Default templates could not be restored.", 500);
  }
}
