import { redirect } from "next/navigation";
import { GenerationLibrary } from "@/components/generation-library";
import { getUserId } from "@/lib/auth";
import { listGenerations, listTemplates } from "@/lib/store";

export const dynamic = "force-dynamic";

export default async function GalleryPage() {
  const userId = await getUserId();
  if (!userId) redirect("/login");
  const [generations, templates] = await Promise.all([
    listGenerations(userId),
    listTemplates(),
  ]);

  return (
    <GenerationLibrary
      initialGenerations={generations.filter((item) => item.saved)}
      templates={templates}
      savedOnly
      title="My gallery"
      description="Saved results for review. Approve an image only after you compare it with the real product."
    />
  );
}
