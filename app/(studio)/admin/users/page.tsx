import { redirect } from "next/navigation";
import { isAdmin, isAuthenticated } from "@/lib/auth";
import { AdminUsersClient } from "./users-client";

export const dynamic = "force-dynamic";

export default async function AdminUsersPage() {
  if (!(await isAuthenticated())) redirect("/login");
  if (!(await isAdmin())) redirect("/generate");

  return <AdminUsersClient />;
}
