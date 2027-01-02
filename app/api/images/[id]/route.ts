import { NextResponse } from "next/server";
import {
  errorResponse,
  firstIssue,
  logServerError,
  readJson,
  requireStudioApiUser
} from "@/lib/api";
import { patchGenerationSchema } from "@/lib/schemas";
import { getGeneration, removeGeneration, saveGeneration } from "@/lib/store";
import { deleteImageByUrl } from "@/lib/storage";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: RouteContext) {
  const auth = await requireStudioApiUser();
  if (auth.response) return auth.response;
  const { id } = await params;
  const generation = await getGeneration(id, auth.userId);
  if (!generation) return errorResponse("Generation not found.", 404);
  return NextResponse.json({ generation });
}

export async function PATCH(request: Request, { params }: RouteContext) {
  const auth = await requireStudioApiUser();
  if (auth.response) return auth.response;
  const { id } = await params;
  const generation = await getGeneration(id, auth.userId);
  if (!generation) return errorResponse("Generation not found.", 404);

  const parsed = patchGenerationSchema.safeParse(await readJson(request));
  if (!parsed.success) return errorResponse(firstIssue(parsed.error), 400);

  const updated = {
    ...generation,
    ...(typeof parsed.data.saved === "boolean" ? { saved: parsed.data.saved } : {}),
    ...(typeof parsed.data.reviewed === "boolean" ? { reviewed: parsed.data.reviewed } : {}),
  };
  await saveGeneration(updated);
  return NextResponse.json({ generation: updated });
}

export async function DELETE(_request: Request, { params }: RouteContext) {
  const auth = await requireStudioApiUser();
  if (auth.response) return auth.response;
  const { id } = await params;
  const generation = await getGeneration(id, auth.userId);
  if (!generation) return errorResponse("Generation not found.", 404);

  try {
    await Promise.all(generation.generatedImageUrls.map((url) => deleteImageByUrl(url)));
    await removeGeneration(generation);
    return NextResponse.json({ ok: true });
  } catch (error) {
    logServerError("delete generation", error);
    return errorResponse("The generation could not be deleted.", 500);
  }
}
