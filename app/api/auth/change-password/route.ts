import { NextResponse } from "next/server";
import { errorResponse, logServerError, readJson, requireApiUser } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { changePassword, getUserById, verifyPassword } from "@/lib/users";

export const runtime = "nodejs";

const MIN_PASSWORD_LENGTH = 8;

export async function POST(request: Request) {
  const auth = await requireApiUser();
  if (auth.response) return auth.response;

  const limit = rateLimit(`change-password:${auth.userId}`, 5, 15 * 60_000);
  if (!limit.ok) {
    return errorResponse("Too many attempts. Wait 15 minutes.", 429);
  }

  const body = (await readJson(request)) as {
    currentPassword?: unknown;
    newPassword?: unknown;
  } | null;

  const currentPassword = typeof body?.currentPassword === "string" ? body.currentPassword : "";
  const newPassword = typeof body?.newPassword === "string" ? body.newPassword : "";

  if (!newPassword || newPassword.length < MIN_PASSWORD_LENGTH) {
    return errorResponse(`New password must be at least ${MIN_PASSWORD_LENGTH} characters.`, 400);
  }

  try {
    const user = await getUserById(auth.userId);

    // Legacy single-password mode has no user record.
    if (!user) {
      return errorResponse("Password change is not available in single-password mode.", 400);
    }

    if (currentPassword && !(await verifyPassword(currentPassword, user.passwordHash))) {
      return errorResponse("Current password is incorrect.", 401);
    }

    await changePassword(user.id, newPassword);
    return NextResponse.json({ ok: true });
  } catch (error) {
    logServerError("change-password", error);
    return errorResponse("The password could not be updated.", 500);
  }
}
