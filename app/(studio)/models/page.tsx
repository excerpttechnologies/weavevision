import { redirect } from "next/navigation";
import { getUserId } from "@/lib/auth";
import { listCustomModels } from "@/lib/store";
import { ModelLibrary } from "./model-library";

export const dynamic = "force-dynamic";

export default async function ModelsPage() {
  const userId = await getUserId();
  if (!userId) redirect("/login");
  const custom = await listCustomModels();
  return <ModelLibrary initialCustom={custom} />;
}
