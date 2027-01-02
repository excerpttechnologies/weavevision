import { NextResponse } from "next/server";
import {
  errorResponse,
  firstIssue,
  logServerError,
  readJson,
  requireStudioApiUser
} from "@/lib/api";
import { MODEL_LIBRARY } from "@/lib/models";
import { rateLimit } from "@/lib/rate-limit";
import { modelCreateSchema } from "@/lib/schemas";
import { createCustomModel, listCustomModels } from "@/lib/store";

export const runtime = "nodejs";

export async function GET() {
  const auth = await requireStudioApiUser();
  if (auth.response) return auth.response;
  try {
    return NextResponse.json({
      library: MODEL_LIBRARY,
      custom: await listCustomModels(),
    });
  } catch (error) {
    logServerError("list models", error);
    return errorResponse("The model library could not be loaded.", 500);
  }
}

export async function POST(request: Request) {
  const auth = await requireStudioApiUser();
  if (auth.response) return auth.response;

  const limit = rateLimit(`models-write:${auth.userId}`, 20, 60_000);
  if (!limit.ok) return errorResponse("Too many model changes. Wait a minute.", 429);

  const parsed = modelCreateSchema.safeParse(await readJson(request));
  if (!parsed.success) return errorResponse(firstIssue(parsed.error), 400);

  try {
    const model = await createCustomModel(parsed.data);
    return NextResponse.json({ model }, { status: 201 });
  } catch (error) {
    logServerError("create model", error);
    return errorResponse("The model could not be saved.", 500);
  }
}
