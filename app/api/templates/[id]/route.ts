import { NextResponse } from "next/server";
import {
  errorResponse,
  firstIssue,
  logServerError,
  readJson,
  requireStudioApiUser
} from "@/lib/api";
import { templateUpdateSchema } from "@/lib/schemas";
import { deleteTemplate, getTemplate, saveTemplate } from "@/lib/store";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: RouteContext) {
  const auth = await requireStudioApiUser();
  if (auth.response) return auth.response;
  const { id } = await params;
  const template = await getTemplate(id);
  if (!template) return errorResponse("Template not found.", 404);

  const parsed = templateUpdateSchema.safeParse(await readJson(request));
  if (!parsed.success) return errorResponse(firstIssue(parsed.error), 400);

  try {
    const next = {
      ...template,
      ...parsed.data,
      id: template.id,
      kind: "template" as const,
      isSystem: template.isSystem,
      updatedAt: new Date().toISOString(),
    };
    await saveTemplate(next);
    return NextResponse.json({ template: next });
  } catch (error) {
    logServerError("update template", error);
    return errorResponse("The template could not be updated.", 500);
  }
}

export async function DELETE(_request: Request, { params }: RouteContext) {
  const auth = await requireStudioApiUser();
  if (auth.response) return auth.response;
  const { id } = await params;
  const template = await getTemplate(id);
  if (!template) return errorResponse("Template not found.", 404);
  if (template.isSystem) {
    return errorResponse("Default templates cannot be deleted. Disable or restore them instead.", 403);
  }
  try {
    await deleteTemplate(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    logServerError("delete template", error);
    return errorResponse("The template could not be deleted.", 500);
  }
}
