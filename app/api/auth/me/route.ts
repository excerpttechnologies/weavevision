import { NextResponse } from "next/server";
import { errorResponse, requireApiUser } from "@/lib/api";
import { getSession } from "@/lib/auth";
import { getUserById } from "@/lib/users";

export const runtime = "nodejs";

export async function GET() {
  const auth = await requireApiUser();
  if (auth.response) return auth.response;

  const session = await getSession();
  if (!session) return errorResponse("Not authenticated.", 401);

  // Legacy single-password mode.
  if (auth.userId === "local") {
    return NextResponse.json({
      user: {
        id: "local",
        fullName: "Studio User",
        email: "",
        username: "local",
        role: "admin",
        status: "active",
        mustChangePassword: false,
      },
    });
  }

  const user = await getUserById(auth.userId);
  if (!user) return errorResponse("User not found.", 404);

  const { passwordHash: _hash, ...safe } = user;
  return NextResponse.json({ user: safe });
}
