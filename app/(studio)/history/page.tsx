import { redirect } from "next/navigation";
import { GenerationLibrary } from "@/components/generation-library";
import { getUserId } from "@/lib/auth";
import { listGenerations, listTemplates } from "@/lib/store";

export const dynamic = "force-dynamic";

export default async function HistoryPage({
  searchParams,
}: {
  searchParams: Promise<{ open?: string }>;
}) {
  const userId = await getUserId();
  if (!userId) redirect("/login");
  const [generations, templates, params] = await Promise.all([
    listGenerations(userId),
    listTemplates(),
    searchParams,
  ]);

  return (
    <GenerationLibrary
      initialGenerations={generations}
      templates={templates}
      savedOnly={false}
      openId={typeof params.open === "string" ? params.open : undefined}
      title="Generation history"
      description="Every request, prompt, setting and token count is stored. Failed requests are kept for the audit trail and never charged."
    />
  );
}
