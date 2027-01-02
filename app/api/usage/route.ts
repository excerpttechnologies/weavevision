import { NextResponse } from "next/server";
import { errorResponse, logServerError, requireStudioApiUser } from "@/lib/api";
import { getImageModelPricing, imageModelLabel } from "@/lib/pricing";
import { imageModel } from "@/lib/openai";
import { getSettings, listGenerations } from "@/lib/store";
import { summarizeUsage } from "@/lib/usage";

export const runtime = "nodejs";

export async function GET() {
  const auth = await requireStudioApiUser();
  if (auth.response) return auth.response;
  try {
    const [settings, generations] = await Promise.all([
      getSettings(auth.userId),
      listGenerations(auth.userId),
    ]);
    const summary = summarizeUsage(generations, settings);
    const model = imageModel();
    return NextResponse.json({
      ...summary,
      model,
      modelLabel: imageModelLabel(model),
      pricing: getImageModelPricing(model),
      recent: generations.slice(0, 20),
    });
  } catch (error) {
    logServerError("usage", error);
    return errorResponse("Usage data could not be loaded.", 500);
  }
}
