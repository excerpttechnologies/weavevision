import { NextResponse } from "next/server";
import { errorResponse, logServerError, readJson } from "@/lib/api";
import { clearSessionCookie } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import {
  changePassword,
  getPasswordResetToken,
  getUserById,
  markResetTokenUsed,
} from "@/lib/users";

export const runtime = "nodejs";

const MIN_PASSWORD_LENGTH = 8;

export async function POST(request: Request) {
  const limit = rateLimit("reset-password", 10, 15 * 60_000);
  if (!limit.ok) {
    return errorResponse("Too many requests. Wait 15 minutes before trying again.", 429);
  }

  const body = (await readJson(request)) as {
    token?: unknown;
    password?: unknown;
  } | null;

  const token = typeof body?.token === "string" ? body.token.trim() : "";
  const newPassword = typeof body?.password === "string" ? body.password : "";

  if (!token) {
    return errorResponse("Reset token is required.", 400);
  }

  if (!newPassword || newPassword.length < MIN_PASSWORD_LENGTH) {
    return errorResponse(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`, 400);
  }

  try {
    const resetRecord = await getPasswordResetToken(token);
    if (!resetRecord) {
      return errorResponse("This reset link is invalid or has expired.", 400);
    }

    const user = await getUserById(resetRecord.userId);
    if (!user || user.status !== "active") {
      return errorResponse("This account is not available.", 403);
    }
    if (user.role === "bulk") {
      return errorResponse("This account uses managed credentials and cannot be reset here.", 403);
    }

    await changePassword(user.id, newPassword);
    await markResetTokenUsed(resetRecord.id);
    // Clear any existing session so they must log in with the new password.
    await clearSessionCookie();

    return NextResponse.json({ ok: true });
  } catch (error) {
    logServerError("reset-password", error);
    return errorResponse("The password could not be reset.", 500);
  }
}
