import { redirect } from "next/navigation";
import { getUserId } from "@/lib/auth";
import { listTemplates } from "@/lib/store";
import { TemplateManager } from "./template-manager";

export const dynamic = "force-dynamic";

export default async function TemplatesPage() {
  const userId = await getUserId();
  if (!userId) redirect("/login");
  const templates = await listTemplates();

  return <TemplateManager initialTemplates={templates} />;
}
