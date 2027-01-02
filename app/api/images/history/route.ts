import { NextResponse } from "next/server";
import { requireStudioApiUser } from "@/lib/api";
import { listGenerations } from "@/lib/store";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const auth = await requireStudioApiUser();
  if (auth.response) return auth.response;

  const url = new URL(request.url);
  const savedOnly = url.searchParams.get("saved") === "true";
  const templateId = url.searchParams.get("templateId") ?? "";
  const status = url.searchParams.get("status") ?? "";
  const query = (url.searchParams.get("q") ?? "").toLowerCase().trim();
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 60)));

  let generations = await listGenerations(auth.userId);
  if (savedOnly) generations = generations.filter((item) => item.saved);
  if (templateId) generations = generations.filter((item) => item.templateId === templateId);
  if (status) generations = generations.filter((item) => item.status === status);
  if (query) {
    generations = generations.filter((item) =>
      [
        item.prompt,
        item.settings.templateName,
        item.settings.subjectName,
        item.settings.backgroundName,
        item.settings.poseName,
        item.attributes?.primaryColor,
        item.attributes?.borderColor,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(query),
    );
  }

  return NextResponse.json({ generations: generations.slice(0, limit) });
}
