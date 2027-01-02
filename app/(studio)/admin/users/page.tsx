import { redirect } from "next/navigation";
import { getAccessIdentity, isBulkRole } from "@/lib/access";
import { AdminUsersClient } from "./users-client";

export const dynamic = "force-dynamic";

export default async function AdminUsersPage() {
  const identity = await getAccessIdentity();
  if (!identity) redirect("/login");
  if (isBulkRole(identity.role)) redirect("/bulk");
  if (identity.role !== "admin") redirect("/");

  return <AdminUsersClient />;
}
