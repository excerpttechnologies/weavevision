import { NextResponse } from "next/server";
import { errorResponse, logServerError, readJson } from "@/lib/api";
import { getAccessIdentity } from "@/lib/access";
import {
  changePassword,
  countAdmins,
  deleteUser,
  getUserByEmail,
  getUserById,
  getUserByUsername,
  updateUser,
} from "@/lib/users";

export const runtime = "nodejs";

async function requireAdmin() {
  const identity = await getAccessIdentity();
  if (!identity) return { response: errorResponse("Sign in to continue.", 401) };
  if (identity.role !== "admin") {
    return { response: errorResponse("Admin access required.", 403) };
  }
  return { userId: identity.userId };
}

/** Get one user */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;
  const { id } = await params;
  const user = await getUserById(id);
  if (!user) return errorResponse("User not found.", 404);
  const { passwordHash: _hash, ...safe } = user;
  return NextResponse.json({ user: safe });
}

/** Update a user */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;
  const { id } = await params;

  const user = await getUserById(id);
  if (!user) return errorResponse("User not found.", 404);

  const body = (await readJson(request)) as {
    fullName?: unknown;
    email?: unknown;
    username?: unknown;
    role?: unknown;
    status?: unknown;
    newPassword?: unknown;
    mustChangePassword?: unknown;
  } | null;

  // Guard: prevent removing the last active admin.
  if ((body?.role === "user" || body?.role === "bulk") && user.role === "admin") {
    if ((await countAdmins()) <= 1) {
      return errorResponse("Cannot demote the last active administrator.", 400);
    }
  }
  if (body?.status === "inactive" && user.role === "admin") {
    if ((await countAdmins()) <= 1) {
      return errorResponse("Cannot deactivate the last active administrator.", 400);
    }
  }

  // Check uniqueness if email/username is changing.
  if (typeof body?.email === "string" && body.email !== user.email) {
    const existing = await getUserByEmail(body.email as string);
    if (existing && existing.id !== id) return errorResponse("That email is already registered.", 409);
  }
  if (typeof body?.username === "string" && body.username !== user.username) {
    const existing = await getUserByUsername(body.username as string);
    if (existing && existing.id !== id) return errorResponse("That username is already taken.", 409);
  }

  try {
    const patch: Parameters<typeof updateUser>[1] = {};
    if (typeof body?.fullName === "string") patch.fullName = body.fullName.trim();
    if (typeof body?.email === "string") patch.email = body.email.toLowerCase().trim();
    if (typeof body?.username === "string") patch.username = body.username.toLowerCase().trim();
    if (body?.role === "admin" || body?.role === "user" || body?.role === "bulk") patch.role = body.role;
    if (body?.status === "active" || body?.status === "inactive") patch.status = body.status;
    if (typeof body?.mustChangePassword === "boolean") patch.mustChangePassword = body.mustChangePassword;

    const updated = await updateUser(id, patch);

    // Optional admin-side password reset.
    if (typeof body?.newPassword === "string" && body.newPassword.length >= 8) {
      await changePassword(id, body.newPassword as string);
    }

    if (!updated) return errorResponse("User not found.", 404);
    const { passwordHash: _hash, ...safe } = updated;
    return NextResponse.json({ user: safe });
  } catch (error) {
    logServerError("admin update user", error);
    return errorResponse("The user could not be updated.", 500);
  }
}

/** Delete a user (admin only, cannot delete yourself or last admin) */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;
  const { id } = await params;

  if (id === auth.userId) {
    return errorResponse("You cannot delete your own account.", 400);
  }

  const user = await getUserById(id);
  if (!user) return errorResponse("User not found.", 404);

  if (user.role === "admin" && (await countAdmins()) <= 1) {
    return errorResponse("Cannot delete the last active administrator.", 400);
  }

  try {
    await deleteUser(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    logServerError("admin delete user", error);
    return errorResponse("The user could not be deleted.", 500);
  }
}
