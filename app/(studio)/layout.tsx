import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { getAccessIdentity } from "@/lib/access";

export default async function StudioLayout({ children }: { children: React.ReactNode }) {
  const identity = await getAccessIdentity();
  if (!identity) {
    redirect("/login");
  }
  return <AppShell role={identity.role}>{children}</AppShell>;
}
