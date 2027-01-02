import { NextResponse } from "next/server";
import { errorResponse, logServerError, readJson } from "@/lib/api";
import {
  passwordMatches,
  setLegacySessionCookie,
  setSessionCookie,
} from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import {
  bootstrapAdminIfNeeded,
  ensureBulkAccountIfNeeded,
  getUserByIdentifier,
  updateUser,
  verifyPassword,
} from "@/lib/users";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const limit = rateLimit("login", 10, 60_000);
  if (!limit.ok) {
    return errorResponse("Too many sign-in attempts. Wait a minute before trying again.", 429);
  }

  const body = (await readJson(request)) as {
    identifier?: unknown;
    password?: unknown;
    rememberMe?: unknown;
  } | null;

  const identifier = typeof body?.identifier === "string" ? body.identifier.trim() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  const rememberMe = body?.rememberMe === true;

  if (!identifier || !password) {
    return errorResponse("Email/username and password are required.", 400);
  }

  // ── Legacy single-password mode (APP_PASSWORD env var) ────────────────────
  if (process.env.APP_PASSWORD?.trim()) {
    // If using old single-password gate, accept the password directly.
    if (!passwordMatches(password)) {
      return errorResponse("Invalid credentials.", 401);
    }
    try {
      await setLegacySessionCookie();
      return NextResponse.json({ ok: true });
    } catch (error) {
      logServerError("login", error);
      return errorResponse("The session could not be created.", 500);
    }
  }

  // ── Multi-user mode ───────────────────────────────────────────────────────
  // Bootstrap the first admin from env vars if the user table is empty, and
  // make sure the dedicated bulk-role account exists.
  await bootstrapAdminIfNeeded();
  await ensureBulkAccountIfNeeded();

  const user = await getUserByIdentifier(identifier);

  // Constant-time response — never reveal whether the account exists.
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    return errorResponse("Invalid credentials.", 401);
  }

  if (user.status !== "active") {
    return errorResponse("This account has been deactivated. Contact your administrator.", 403);
  }

  try {
    // Record the login timestamp.
    await updateUser(user.id, { lastLoginAt: new Date().toISOString() });
    await setSessionCookie(user, rememberMe);

    return NextResponse.json({
      ok: true,
      mustChangePassword: user.mustChangePassword,
      user: {
        id: user.id,
        fullName: user.fullName,
        email: user.email,
        username: user.username,
        role: user.role,
      },
    });
  } catch (error) {
    logServerError("login", error);
    return errorResponse("The session could not be created.", 500);
  }
}
