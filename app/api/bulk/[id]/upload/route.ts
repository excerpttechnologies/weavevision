import { NextResponse } from "next/server";
import {
  errorResponse,
  firstIssue,
  logServerError,
  readJson,
  requireBulkApiUser
} from "@/lib/api";
import { uploadApprovedItems } from "@/lib/bulk-control";
import { bulkJobUploadSchema } from "@/lib/schemas";
import { getBulkJob } from "@/lib/store";

export const runtime = "nodejs";
export const maxDuration = 300;

type RouteContext = { params: Promise<{ id: string }> };

/**
 * Manual Cloudflare R2 upload of approved images only. Rejected and unreviewed
 * images are never uploaded, regardless of the selected upload mode.
 */
export async function POST(request: Request, { params }: RouteContext) {
  const auth = await requireBulkApiUser();
  if (auth.response) return auth.response;
  const { id } = await params;

  const parsed = bulkJobUploadSchema.safeParse(await readJson(request));
  if (!parsed.success) return errorResponse(firstIssue(parsed.error), 400);

  try {
    const job = await getBulkJob(id, auth.userId);
    if (!job) return errorResponse("Bulk job not found.", 404);

    const upload = await uploadApprovedItems(job, { itemIds: parsed.data.itemIds });
    const message =
      upload.uploaded === 0 && upload.failed === 0
        ? "No approved images are waiting for upload. Rejected and unreviewed images are never uploaded."
        : `Uploaded ${upload.uploaded} approved image${upload.uploaded === 1 ? "" : "s"} to Cloudflare R2${
            upload.failed > 0 ? ` · ${upload.failed} failed` : ""
          }. Rejected and unreviewed images were skipped.`;
    return NextResponse.json({ job, upload, message });
  } catch (error) {
    logServerError("bulk upload approved", error);
    return errorResponse("The approved images could not be uploaded.", 500);
  }
}
