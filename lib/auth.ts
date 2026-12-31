import crypto from "node:crypto";
import { cookies } from "next/headers";
import type { UserRecord, UserRole } from "./types";

const COOKIE_NAME = "woven_session";
const MAX_AGE_DEFAULT = 60 * 60 * 24 * 1;    // 1 day (default, no remember-me)
const MAX_AGE_REMEMBER = 60 * 60 * 24 * 30;  // 30 days (remember me)

export type SessionPayload = {
  userId: string;
  role: UserRole;
  exp: number;
};

function secret(): string {
  return process.env.AUTH_SECRET?.trim() || "woven-local-development-secret";
}

/** True when a password gate or user database is protecting the app. */
export function authConfigured(): boolean {
  // Legacy single-password mode
  if (process.env.APP_PASSWORD?.trim()) return true;
  // Multi-user mode is always enabled when this codebase runs
  return true;
}

export function authSecretIsDefault(): boolean {
  return !process.env.AUTH_SECRET?.trim();
}

function sign(payload: string): string {
  return crypto.createHmac("sha256", secret()).update(payload).digest("base64url");
}

export function createSessionToken(payload: SessionPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${encoded}.${sign(encoded)}`;
}

export function verifySessionToken(token: string | undefined): SessionPayload | null {
  if (!token) return null;
  const dot = token.lastIndexOf(".");
  if (dot < 1) return null;
  const encoded = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  const expected = sign(encoded);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as SessionPayload;
    if (typeof payload.exp !== "number" || payload.exp <= Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

/** Returns the userId from the current session, or null if not authenticated. */
export async function getUserId(): Promise<string | null> {
  const store = await cookies();
  const token = store.get(COOKIE_NAME)?.value;
  const payload = verifySessionToken(token);
  return payload?.userId ?? null;
}

/** Returns the full session payload (userId + role), or null. */
export async function getSession(): Promise<SessionPayload | null> {
  const store = await cookies();
  const token = store.get(COOKIE_NAME)?.value;
  return verifySessionToken(token);
}

export async function isAuthenticated(): Promise<boolean> {
  return (await getUserId()) !== null;
}

export async function isAdmin(): Promise<boolean> {
  const session = await getSession();
  return session?.role === "admin";
}

export const SESSION_COOKIE_NAME = COOKIE_NAME;
export const SESSION_MAX_AGE = MAX_AGE_REMEMBER;

export async function setSessionCookie(user: UserRecord, rememberMe = false): Promise<void> {
  const maxAge = rememberMe ? MAX_AGE_REMEMBER : MAX_AGE_DEFAULT;
  const payload: SessionPayload = {
    userId: user.id,
    role: user.role,
    exp: Date.now() + maxAge * 1000,
  };
  const store = await cookies();
  store.set(COOKIE_NAME, createSessionToken(payload), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const store = await cookies();
  store.delete(COOKIE_NAME);
}

// ── Legacy single-password compatibility ─────────────────────────────────────
// When APP_PASSWORD is set and no user database row exists, the old token
// format (userId = "local") is accepted so existing sessions keep working.

export function passwordMatches(candidate: string): boolean {
  const expected = process.env.APP_PASSWORD ?? "";
  if (!expected) return true;
  const a = Buffer.from(candidate);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Mint a legacy "local" session for single-password mode. */
export async function setLegacySessionCookie(): Promise<void> {
  const maxAge = MAX_AGE_REMEMBER;
  const payload: SessionPayload = {
    userId: "local",
    role: "admin",
    exp: Date.now() + maxAge * 1000,
  };
  const store = await cookies();
  store.set(COOKIE_NAME, createSessionToken(payload), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge,
  });
}
