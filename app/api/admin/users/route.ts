import { NextResponse } from "next/server";
import { errorResponse, logServerError, readJson } from "@/lib/api";
import { getAccessIdentity } from "@/lib/access";
import {
  createUser,
  getUserByEmail,
  getUserByUsername,
  listUsers,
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

/** List all users (admin only) */
export async function GET() {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const users = await listUsers();
  // Strip password hashes before returning.
  const safe = users.map(({ passwordHash: _hash, ...user }) => user);
  return NextResponse.json({ users: safe });
}

/** Create a new user (admin only) */
export async function POST(request: Request) {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const body = (await readJson(request)) as {
    fullName?: unknown;
    email?: unknown;
    username?: unknown;
    password?: unknown;
    role?: unknown;
    status?: unknown;
    mustChangePassword?: unknown;
  } | null;

  const fullName = typeof body?.fullName === "string" ? body.fullName.trim() : "";
  const email = typeof body?.email === "string" ? body.email.toLowerCase().trim() : "";
  const username = typeof body?.username === "string" ? body.username.toLowerCase().trim() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  const role = body?.role === "admin" ? "admin" : body?.role === "bulk" ? "bulk" : "user";
  const status = body?.status === "inactive" ? "inactive" : "active";
  const mustChangePassword = body?.mustChangePassword !== false;

  if (!fullName) return errorResponse("Full name is required.", 400);
  if (!email || !email.includes("@")) return errorResponse("Valid email is required.", 400);
  if (!username || username.length < 3) return errorResponse("Username must be at least 3 characters.", 400);
  if (!password || password.length < 8) return errorResponse("Password must be at least 8 characters.", 400);

  const [existingEmail, existingUsername] = await Promise.all([
    getUserByEmail(email),
    getUserByUsername(username),
  ]);

  if (existingEmail) return errorResponse("That email is already registered.", 409);
  if (existingUsername) return errorResponse("That username is already taken.", 409);

  try {
    const user = await createUser({ fullName, email, username, password, role, status, mustChangePassword });
    const { passwordHash: _hash, ...safe } = user;
    return NextResponse.json({ user: safe }, { status: 201 });
  } catch (error) {
    logServerError("admin create user", error);
    return errorResponse("The user could not be created.", 500);
  }
}
