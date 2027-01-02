import { requireStudioPage } from "@/lib/page-access";
import { listCustomModels } from "@/lib/store";
import { ModelLibrary } from "./model-library";

export const dynamic = "force-dynamic";

export default async function ModelsPage() {
  await requireStudioPage();
  const custom = await listCustomModels();
  return <ModelLibrary initialCustom={custom} />;
}
