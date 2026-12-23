import { NextResponse } from "next/server";
import { errorResponse, logServerError, readJson } from "@/lib/api";
import {
  authConfigured,
  passwordMatches,
  setSessionCookie,
} from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const limit = rateLimit("login", 15, 60_000);
  if (!limit.ok) return errorResponse("Too many sign-in attempts. Wait a minute.", 429);

  if (!authConfigured()) {
    return NextResponse.json({ ok: true, authRequired: false });
  }

  const body = (await readJson(request)) as { password?: unknown } | null;
  const password = typeof body?.password === "string" ? body.password : "";
  if (!passwordMatches(password)) {
    return errorResponse("The password is not correct.", 401);
  }

  try {
    await setSessionCookie();
    return NextResponse.json({ ok: true });
  } catch (error) {
    logServerError("login", error);
    return errorResponse("The session could not be created.", 500);
  }
}
