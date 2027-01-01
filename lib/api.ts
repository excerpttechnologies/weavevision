import { NextResponse } from "next/server";
import { getUserId } from "./auth";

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
