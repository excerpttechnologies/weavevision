import { NextResponse } from "next/server";
import { errorResponse, logServerError, requireStudioApiUser } from "@/lib/api";
import { removeCustomModel } from "@/lib/store";

export const runtime = "nodejs";

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireStudioApiUser();
  if (auth.response) return auth.response;
  const { id } = await params;
  try {
    await removeCustomModel(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    logServerError("delete model", error);
    return errorResponse("The model could not be deleted.", 500);
  }
}
