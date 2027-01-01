import { redirect } from "next/navigation";
import { getUserId } from "@/lib/auth";
import { geminiImageModel } from "@/lib/gemini";
import { imageModel } from "@/lib/openai";
import { isQueueConfigured } from "@/lib/queue";
import { BULK_MAX_ITEMS } from "@/lib/schemas";
import { getSettings, listBulkJobs, listCustomModels, listTemplates } from "@/lib/store";
import type { AiProvider } from "@/lib/types";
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

  const defaultProvider: AiProvider =
    (process.env.DEFAULT_AI_PROVIDER?.trim().toLowerCase() as AiProvider | undefined) ?? "openai";

  return (
    <BulkCatalog
      templates={templates}
      settings={settings}
      customModels={customModels}
      initialJobs={jobs}
      model={imageModel()}
      geminiModel={geminiImageModel()}
      defaultProvider={defaultProvider}
      queueConfigured={isQueueConfigured()}
      maxItems={BULK_MAX_ITEMS}
    />
  );
}
