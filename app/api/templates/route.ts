import crypto from "node:crypto";
import { NextResponse } from "next/server";
import {
  errorResponse,
  firstIssue,
  logServerError,
  readJson,
  requireStudioApiUser
} from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { templateCreateSchema } from "@/lib/schemas";
import { listTemplates, saveTemplate } from "@/lib/store";
import type { TemplateRecord } from "@/lib/types";

export const runtime = "nodejs";

export async function GET() {
  const auth = await requireStudioApiUser();
  if (auth.response) return auth.response;
  try {
    return NextResponse.json({ templates: await listTemplates() });
  } catch (error) {
    logServerError("list templates", error);
    return errorResponse("Templates could not be loaded.", 500);
  }
}

export async function POST(request: Request) {
  const auth = await requireStudioApiUser();
  if (auth.response) return auth.response;

  const limit = rateLimit(`templates-write:${auth.userId}`, 30, 60_000);
  if (!limit.ok) return errorResponse("Too many template changes. Wait a minute.", 429);

  const parsed = templateCreateSchema.safeParse(await readJson(request));
  if (!parsed.success) return errorResponse(firstIssue(parsed.error), 400);

  const slug = parsed.data.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 50);
  const now = new Date().toISOString();
  const template: TemplateRecord = {
    id: `custom-${slug || "template"}-${crypto.randomUUID().slice(0, 8)}`,
    kind: "template",
    name: parsed.data.name,
    description: parsed.data.description,
    instructions: parsed.data.instructions,
    category: parsed.data.category,
    isSystem: false,
    enabled: parsed.data.enabled,
    isDefault: parsed.data.isDefault,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await saveTemplate(template);
    return NextResponse.json({ template }, { status: 201 });
  } catch (error) {
    logServerError("create template", error);
    return errorResponse("The template could not be saved.", 500);
  }
}
