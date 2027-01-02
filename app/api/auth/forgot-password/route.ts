import { NextResponse } from "next/server";
import { errorResponse, logServerError, readJson } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { createPasswordResetToken, getUserByEmail } from "@/lib/users";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const limit = rateLimit("forgot-password", 5, 15 * 60_000);
  if (!limit.ok) {
    return errorResponse("Too many requests. Wait 15 minutes before trying again.", 429);
  }

  const body = (await readJson(request)) as { email?: unknown } | null;
  const email = typeof body?.email === "string" ? body.email.toLowerCase().trim() : "";

  if (!email) {
    return errorResponse("Email address is required.", 400);
  }

  try {
    // Always return the same response regardless of whether the email exists
    // so we don't leak which addresses are registered.
    const user = await getUserByEmail(email);
    // The dedicated bulk operator account keeps its fixed configured credentials.
    if (user && user.status === "active" && user.role !== "bulk") {
      const resetRecord = await createPasswordResetToken(user.id);
      // In a production deployment, send this via email.
      // For now, log it server-side so the admin can relay it.
      const resetUrl = `${process.env.NEXT_PUBLIC_APP_URL ?? ""}/reset-password?token=${resetRecord.token}`;
      console.info(`[woven] Password reset for ${user.email}: ${resetUrl}`);
      // TODO: integrate email provider here — send resetUrl to user.email
    }
  } catch (error) {
    logServerError("forgot-password", error);
  }

  // Always return success to prevent email enumeration.
  return NextResponse.json({
    ok: true,
    message:
      "If that email is registered, a reset link has been sent. Check the server log if email is not configured.",
  });
}
