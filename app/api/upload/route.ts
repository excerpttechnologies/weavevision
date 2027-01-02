import { NextResponse } from "next/server";
import { errorResponse, logServerError, requireStudioApiUser } from "@/lib/api";
import { ImageValidationError, processImage } from "@/lib/image";
import { rateLimit } from "@/lib/rate-limit";
import { saveImage } from "@/lib/storage";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  const auth = await requireStudioApiUser();
  if (auth.response) return auth.response;

  const limit = rateLimit(`upload:${auth.userId}`, 40, 60_000);
  if (!limit.ok) {
    return errorResponse("Too many uploads. Wait a minute, then try again.", 429);
  }

  try {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return errorResponse("Choose an image file to upload.", 400);
    }
    const arrayBuffer = await file.arrayBuffer();
    const processed = await processImage(Buffer.from(arrayBuffer));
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
    logServerError("upload", error);
    return errorResponse("The image could not be saved. Try again.", 500);
  }
}
