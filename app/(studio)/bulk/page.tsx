import { redirect } from "next/navigation";
import { getUserId } from "@/lib/auth";
import { imageModel } from "@/lib/openai";
import { isQueueConfigured } from "@/lib/queue";
import { BULK_MAX_ITEMS } from "@/lib/schemas";
import { getSettings, listBulkJobs, listCustomModels, listTemplates } from "@/lib/store";
import { BulkCatalog } from "./bulk-catalog";

export const dynamic = "force-dynamic";

export default async function BulkPage() {
  const userId = await getUserId();
  if (!userId) redirect("/login");

  const [templates, settings, customModels, jobs] = await Promise.all([
    listTemplates(false),
    getSettings(userId),
    listCustomModels(),
    listBulkJobs(userId),
  ]);
  if (templates.length === 0) redirect("/templates");

  return (
    <BulkCatalog
      templates={templates}
      settings={settings}
      customModels={customModels}
      initialJobs={jobs}
      model={imageModel()}
      queueConfigured={isQueueConfigured()}
      maxItems={BULK_MAX_ITEMS}
    />
  );
}
