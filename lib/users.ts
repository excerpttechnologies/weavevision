import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { deleteDoc, getDoc, listDocs, putDoc, type StudioDoc } from "./db";
import type { PasswordResetToken, UserRecord, UserRole, UserStatus } from "./types";

const BCRYPT_ROUNDS = 12;
const RESET_TOKEN_EXPIRES_MS = 60 * 60 * 1000; // 1 hour

// ── Password hashing ──────────────────────────────────────────────────────────

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, BCRYPT_ROUNDS);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

// ── User CRUD ─────────────────────────────────────────────────────────────────

export async function listUsers(): Promise<UserRecord[]> {
  const docs = await listDocs("user");
  return (docs as unknown as UserRecord[]).sort((a, b) =>
    a.createdAt < b.createdAt ? -1 : 1,
  );
}

export async function getUserById(id: string): Promise<UserRecord | null> {
  const doc = await getDoc(id);
  if (!doc || doc.kind !== "user") return null;
  return doc as unknown as UserRecord;
}

export async function getUserByEmail(email: string): Promise<UserRecord | null> {
  const users = await listUsers();
  return users.find((u) => u.email.toLowerCase() === email.toLowerCase()) ?? null;
}

export async function getUserByUsername(username: string): Promise<UserRecord | null> {
  const users = await listUsers();
  return users.find((u) => u.username.toLowerCase() === username.toLowerCase()) ?? null;
}

/** Find a user by email OR username (for the login form identifier field). */
export async function getUserByIdentifier(identifier: string): Promise<UserRecord | null> {
  const lower = identifier.toLowerCase().trim();
  const users = await listUsers();
  return (
    users.find((u) => u.email.toLowerCase() === lower || u.username.toLowerCase() === lower) ??
    null
  );
}

export async function countAdmins(): Promise<number> {
  const users = await listUsers();
  return users.filter((u) => u.role === "admin" && u.status === "active").length;
}

export async function saveUser(user: UserRecord): Promise<UserRecord> {
  await putDoc(user as unknown as StudioDoc);
  return user;
}

export async function createUser(input: {
  fullName: string;
  email: string;
  username: string;
  password: string;
  role: UserRole;
  status?: UserStatus;
  mustChangePassword?: boolean;
}): Promise<UserRecord> {
  const now = new Date().toISOString();
  const user: UserRecord = {
    id: `user-${crypto.randomUUID()}`,
    kind: "user",
    fullName: input.fullName.trim(),
    email: input.email.toLowerCase().trim(),
    username: input.username.toLowerCase().trim(),
    passwordHash: await hashPassword(input.password),
    role: input.role,
    status: input.status ?? "active",
    mustChangePassword: input.mustChangePassword ?? false,
    createdAt: now,
    updatedAt: now,
  };
  await saveUser(user);
  return user;
}

export async function updateUser(
  id: string,
  patch: Partial<
    Pick<UserRecord, "fullName" | "email" | "username" | "role" | "status" | "mustChangePassword" | "lastLoginAt">
  >,
): Promise<UserRecord | null> {
  const user = await getUserById(id);
  if (!user) return null;
  const updated: UserRecord = {
    ...user,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  await saveUser(updated);
  return updated;
}

export async function changePassword(id: string, newPassword: string): Promise<UserRecord | null> {
  const user = await getUserById(id);
  if (!user) return null;
  const updated: UserRecord = {
    ...user,
    passwordHash: await hashPassword(newPassword),
    mustChangePassword: false,
    updatedAt: new Date().toISOString(),
  };
  await saveUser(updated);
  return updated;
}

export async function deleteUser(id: string): Promise<void> {
  await deleteDoc(id);
}

// ── Password-reset tokens ─────────────────────────────────────────────────────

function generateSecureToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

export async function createPasswordResetToken(userId: string): Promise<PasswordResetToken> {
  // Invalidate any existing unused token for this user.
  const existing = await listDocs("password-reset");
  for (const doc of existing as unknown as PasswordResetToken[]) {
    if (doc.userId === userId && !doc.usedAt) {
      await deleteDoc(doc.id);
    }
  }
  const now = new Date();
  const token: PasswordResetToken = {
    id: `reset-${crypto.randomUUID()}`,
    kind: "password-reset",
    userId,
    token: generateSecureToken(),
    expiresAt: new Date(now.getTime() + RESET_TOKEN_EXPIRES_MS).toISOString(),
  };
  await putDoc(token as unknown as StudioDoc);
  return token;
}

export async function getPasswordResetToken(token: string): Promise<PasswordResetToken | null> {
  const docs = await listDocs("password-reset");
  const found = (docs as unknown as PasswordResetToken[]).find((d) => d.token === token);
  if (!found) return null;
  if (found.usedAt) return null;
  if (new Date(found.expiresAt) < new Date()) return null;
  return found;
}

export async function markResetTokenUsed(id: string): Promise<void> {
  const doc = await getDoc(id);
  if (!doc) return;
  await putDoc({ ...doc, usedAt: new Date().toISOString() });
}

// ── Bootstrap: first admin ────────────────────────────────────────────────────

/**
 * Creates the initial admin account from env vars if no users exist.
 * Called lazily on first login attempt.
 */
export async function bootstrapAdminIfNeeded(): Promise<void> {
  const users = await listUsers();
  if (users.length > 0) return;

  const email = process.env.ADMIN_EMAIL?.trim();
  const password = process.env.ADMIN_PASSWORD?.trim();
  const fullName = process.env.ADMIN_NAME?.trim() || "Administrator";
  const username = process.env.ADMIN_USERNAME?.trim() || "admin";

  if (!email || !password) return; // Not configured — admin must be created via seed script.

  await createUser({
    fullName,
    email,
    username,
    password,
    role: "admin",
    status: "active",
    mustChangePassword: true, // Force password change after first login.
  });
}

// ── Bulk Catalog operator account ─────────────────────────────────────────────

const DEFAULT_BULK_ACCOUNT_EMAIL = "tejuexcerpt@gmail.com";
const DEFAULT_BULK_ACCOUNT_PASSWORD = "tejuexcerpt@gmail.com";

/**
 * Credentials of the dedicated Bulk Catalog role account. They can be changed
 * later with BULK_ACCOUNT_EMAIL / BULK_ACCOUNT_PASSWORD without a code change.
 */
export function bulkAccountCredentials(): {
  fullName: string;
  email: string;
  username: string;
  password: string;
} {
  const email = (process.env.BULK_ACCOUNT_EMAIL?.trim() || DEFAULT_BULK_ACCOUNT_EMAIL).toLowerCase();
  return {
    fullName: process.env.BULK_ACCOUNT_NAME?.trim() || "Bulk Catalog",
    email,
    username: email,
    password: process.env.BULK_ACCOUNT_PASSWORD?.trim() || DEFAULT_BULK_ACCOUNT_PASSWORD,
  };
}

/**
 * Creates the bulk-role account on demand if it does not exist yet (and keeps
 * its role as "bulk"). Called on login so a fresh deploy needs no manual seed.
 */
export async function ensureBulkAccountIfNeeded(): Promise<void> {
  const creds = bulkAccountCredentials();
  const existing = await getUserByEmail(creds.email);
  if (existing) {
    if (existing.role !== "bulk") {
      // Convert an existing account with this email into the bulk operator,
      // resetting it to the configured bulk credentials.
      await updateUser(existing.id, {
        fullName: creds.fullName,
        username: creds.username,
        role: "bulk",
        status: "active",
        mustChangePassword: false,
      });
      await changePassword(existing.id, creds.password);
    }
    return;
  }
  await createUser({
    fullName: creds.fullName,
    email: creds.email,
    username: creds.username,
    password: creds.password,
    role: "bulk",
    status: "active",
    mustChangePassword: false,
  });
}
