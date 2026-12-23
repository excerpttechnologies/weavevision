import { redirect } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { getUserId } from "@/lib/auth";
import { getServerInfo } from "@/lib/server-info";
import { getSettings, listTemplates } from "@/lib/store";
import { SettingsForm } from "./settings-form";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const userId = await getUserId();
  if (!userId) redirect("/login");

  const [settings, templates] = await Promise.all([getSettings(userId), listTemplates(false)]);
  const server = getServerInfo();

  return (
    <div>
      <PageHeader
        eyebrow="Workspace"
        title="Settings."
        description="Control spending limits, currency display and the default template. Server credentials stay in environment variables."
      />
      <SettingsForm settings={settings} templates={templates} server={server} />
    </div>
  );
}
