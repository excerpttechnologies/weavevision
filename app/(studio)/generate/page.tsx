import { redirect } from "next/navigation";
import { getUserId } from "@/lib/auth";
import { imageModel } from "@/lib/openai";
import { getSettings, listCustomModels, listTemplates } from "@/lib/store";
import { GenerateStudio } from "./generate-studio";

export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function GeneratePage({ searchParams }: { searchParams: SearchParams }) {
  const userId = await getUserId();
  if (!userId) redirect("/login");

  const params = await searchParams;
  const read = (key: string) => {
    const value = params[key];
    return typeof value === "string" ? value : undefined;
  };

  const [templates, settings, customModels] = await Promise.all([
    listTemplates(false),
    getSettings(userId),
    listCustomModels(),
  ]);

  if (templates.length === 0) redirect("/templates");

  const requestedTemplate = read("template");
  const initialTemplateId =
    templates.find((template) => template.id === requestedTemplate)?.id ??
    templates.find((template) => template.id === settings.defaultTemplateId)?.id ??
    templates[0].id;

  return (
    <GenerateStudio
      templates={templates}
      settings={settings}
      customModels={customModels}
      initialTemplateId={initialTemplateId}
      initialSubjectId={read("subject") ?? ""}
      reuseId={read("reuse") ?? ""}
      model={imageModel()}
    />
  );
}
