import { NextResponse } from "next/server";
import {
  errorResponse,
  firstIssue,
  logServerError,
  readJson,
  requireStudioApiUser
} from "@/lib/api";
import { settingsSchema } from "@/lib/schemas";
import { getServerInfo } from "@/lib/server-info";
import { getSettings, listTemplates, saveSettings } from "@/lib/store";

export const runtime = "nodejs";

function serverInfo() {
  return getServerInfo();
}

export async function GET() {
  const auth = await requireStudioApiUser();
  if (auth.response) return auth.response;
  try {
    const [settings, templates] = await Promise.all([
      getSettings(auth.userId),
      listTemplates(false),
    ]);
    return NextResponse.json({ settings, templates, server: await serverInfo() });
  } catch (error) {
    logServerError("get settings", error);
    return errorResponse("Settings could not be loaded.", 500);
  }
}

export async function POST(request: Request) {
  const auth = await requireStudioApiUser();
  if (auth.response) return auth.response;

  const parsed = settingsSchema.safeParse(await readJson(request));
  if (!parsed.success) return errorResponse(firstIssue(parsed.error), 400);
  if (
    typeof parsed.data.dailyLimitUsd === "number" &&
    typeof parsed.data.monthlyLimitUsd === "number" &&
    parsed.data.dailyLimitUsd > parsed.data.monthlyLimitUsd
  ) {
    return errorResponse("The daily limit cannot be higher than the monthly limit.", 400);
  }

  try {
    const settings = await saveSettings(auth.userId, parsed.data);
    return NextResponse.json({ settings, server: await serverInfo() });
  } catch (error) {
    logServerError("save settings", error);
    return errorResponse("Settings could not be saved.", 500);
  }
}
