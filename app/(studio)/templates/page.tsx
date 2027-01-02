import { requireStudioPage } from "@/lib/page-access";
import { listTemplates } from "@/lib/store";
import { TemplateManager } from "./template-manager";

export const dynamic = "force-dynamic";

export default async function TemplatesPage() {
  await requireStudioPage();
  const templates = await listTemplates();

  return <TemplateManager initialTemplates={templates} />;
}
