import { NextResponse } from "next/server";
import { getAccessIdentity } from "./access";
import { getUserId } from "./auth";
import type { UserRole } from "./types";

export function errorResponse(message: string, status = 400, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function requireApiUser(): Promise<
  { userId: string; response?: never } | { userId?: never; response: NextResponse }
> {
  const userId = await getUserId();
  if (!userId) {
    return { response: errorResponse("Sign in to continue.", 401) };
  }
  return { userId };
}

async function requireApiRoles(
  allowed: UserRole[],
): Promise<
  | { userId: string; role: UserRole; response?: never }
  | { userId?: never; role?: never; response: NextResponse }
> {
  const identity = await getAccessIdentity();
  if (!identity) return { response: errorResponse("Sign in to continue.", 401) };
  if (!allowed.includes(identity.role)) {
    return {
      response: errorResponse("Your account does not have access to this area.", 403, {
        code: "forbidden",
      }),
    };
  }
  return identity;
}

/** Bulk Catalog APIs (R2 folder bulk + Excel barcode bulk) are exclusive to the bulk role. */
export async function requireBulkApiUser() {
  return requireApiRoles(["bulk"]);
}

/** Studio APIs are for admin/user accounts; the bulk role is limited to Bulk Catalog. */
export async function requireStudioApiUser() {
  return requireApiRoles(["admin", "user"]);
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export function firstIssue(error: { issues?: { message?: string }[] } | undefined): string {
  return error?.issues?.[0]?.message ?? "Invalid request data.";
}

export function logServerError(context: string, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  let safe = message;
  for (const key of [
    process.env.OPENAI_API_KEY,
    process.env.GEMINI_API_KEY,
    process.env.ERP_MONGODB,
    process.env.MONGODB_URI,
    process.env.REDIS_URL,
  ]) {
    if (key?.trim()) safe = safe.split(key).join("[redacted]");
  }
  console.error(`[woven] ${context}: ${safe}`);
}
