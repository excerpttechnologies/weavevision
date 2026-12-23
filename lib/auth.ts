import crypto from "node:crypto";
import { cookies } from "next/headers";

const COOKIE_NAME = "woven_session";
const MAX_AGE = 60 * 60 * 24 * 30;

function secret(): string {
  return process.env.AUTH_SECRET?.trim() || "woven-local-development-secret";
}

export function authConfigured(): boolean {
  return Boolean(process.env.APP_PASSWORD?.trim());
}

export function authSecretIsDefault(): boolean {
  return !process.env.AUTH_SECRET?.trim();
}

function sign(payload: string): string {
  return crypto.createHmac("sha256", secret()).update(payload).digest("base64url");
}

export function createSessionToken(): string {
  const payload = JSON.stringify({ userId: "local", exp: Date.now() + MAX_AGE * 1000 });
  const encoded = Buffer.from(payload, "utf8").toString("base64url");
  return `${encoded}.${sign(encoded)}`;
}

export function verifySessionToken(token: string | undefined): boolean {
  if (!token) return false;
  const [encoded, signature] = token.split(".");
  if (!encoded || !signature) return false;
  const expected = sign(encoded);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as {
      exp?: number;
    };
    return typeof payload.exp === "number" && payload.exp > Date.now();
  } catch {
    return false;
  }
}

export function passwordMatches(candidate: string): boolean {
  const expected = process.env.APP_PASSWORD ?? "";
  if (!expected) return true;
  const a = Buffer.from(candidate);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function getUserId(): Promise<string | null> {
  if (!authConfigured()) return "local";
  const store = await cookies();
  return verifySessionToken(store.get(COOKIE_NAME)?.value) ? "local" : null;
}

export async function isAuthenticated(): Promise<boolean> {
  return (await getUserId()) !== null;
}

export const SESSION_COOKIE_NAME = COOKIE_NAME;
export const SESSION_MAX_AGE = MAX_AGE;

export async function setSessionCookie(): Promise<void> {
  const store = await cookies();
  store.set(COOKIE_NAME, createSessionToken(), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: MAX_AGE,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const store = await cookies();
  store.delete(COOKIE_NAME);
}
