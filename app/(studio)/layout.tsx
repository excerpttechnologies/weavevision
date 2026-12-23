import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { isAuthenticated } from "@/lib/auth";

export default async function StudioLayout({ children }: { children: React.ReactNode }) {
  if (!(await isAuthenticated())) {
    redirect("/login");
  }
  return <AppShell>{children}</AppShell>;
}
