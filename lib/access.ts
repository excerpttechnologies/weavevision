import { getSession } from "./auth";
import type { UserRole } from "./types";
import { getUserById } from "./users";

/**
 * Role-based access rules.
 *
 * - "bulk"  : dedicated Bulk Catalog operator. Only R2 folder bulk and Excel
 *             barcode bulk. No other studio areas.
 * - "admin" : studio administration (user management + studio tools). No bulk.
 * - "user"  : regular studio user. No bulk.
 */
export const BULK_ROLE: UserRole = "bulk";

export type AccessIdentity = {
  userId: string;
  role: UserRole;
};

export function isBulkRole(role: UserRole | null | undefined): boolean {
  return role === "bulk";
}

/** Studio areas (generate, models, templates, history, gallery, usage, settings). */
export function canAccessStudio(role: UserRole | null | undefined): boolean {
  return Boolean(role) && role !== "bulk";
}

/** Bulk Catalog (R2 folder bulk + Excel barcode bulk) is exclusive to the bulk role. */
export function canAccessBulkCatalog(role: UserRole | null | undefined): boolean {
  return role === "bulk";
}

export function landingPathForRole(role: UserRole | null | undefined): string {
  return isBulkRole(role) ? "/bulk" : "/generate";
}

/**
 * Signed-in identity with the role read from the current user record, so role
 * changes take effect immediately. Legacy single-password sessions ("local")
 * keep their session role.
 */
export async function getAccessIdentity(): Promise<AccessIdentity | null> {
  const session = await getSession();
  if (!session) return null;
  if (session.userId === "local") return { userId: "local", role: session.role };
  const user = await getUserById(session.userId).catch(() => null);
  if (!user) return { userId: session.userId, role: session.role };
  if (user.status !== "active") return null;
  return { userId: user.id, role: user.role };
}
