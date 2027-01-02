import { redirect } from "next/navigation";
import { getAccessIdentity, isBulkRole, type AccessIdentity } from "./access";

/** Bulk Catalog pages are restricted to the bulk operations role. */
export async function requireBulkPage(): Promise<AccessIdentity> {
  const identity = await getAccessIdentity();
  if (!identity) redirect("/login");
  if (!isBulkRole(identity.role)) redirect("/");
  return identity;
}

/** Studio pages deny the bulk role and send it back to Bulk Catalog. */
export async function requireStudioPage(): Promise<AccessIdentity> {
  const identity = await getAccessIdentity();
  if (!identity) redirect("/login");
  if (isBulkRole(identity.role)) redirect("/bulk");
  return identity;
}
