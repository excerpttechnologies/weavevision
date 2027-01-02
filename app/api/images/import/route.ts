import { NextResponse } from "next/server";
import { errorResponse, firstIssue, logServerError, readJson, requireStudioApiUser } from "@/lib/api";
import { fetchRemoteImage, ImageValidationError, processImage } from "@/lib/image";
import { rateLimit } from "@/lib/rate-limit";
import { importSchema } from "@/lib/schemas";
import { saveImage } from "@/lib/storage";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  const auth = await requireStudioApiUser();
  if (auth.response) return auth.response;

  const limit = rateLimit(`import:${auth.userId}`, 20, 60_000);
  if (!limit.ok) {
    return errorResponse("Too many image imports. Wait a minute, then try again.", 429);
  }

  const parsed = importSchema.safeParse(await readJson(request));
  if (!parsed.success) return errorResponse(firstIssue(parsed.error), 400);

  try {
    const remote = await fetchRemoteImage(parsed.data.url);
    const processed = await processImage(remote.buffer);
    const stored = await saveImage(processed.buffer, processed.extension, processed.contentType);
    return NextResponse.json({
      url: stored.url,
      key: stored.key,
      width: processed.width,
      height: processed.height,
      contentType: processed.contentType,
    });
  } catch (error) {
    if (error instanceof ImageValidationError) {
      return errorResponse(error.message, 400);
    }
    logServerError("image import", error);
    return errorResponse("The image URL could not be imported. Try a direct JPG, PNG or WebP link.", 500);
  }
}
