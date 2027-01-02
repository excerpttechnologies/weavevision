import { errorResponse, logServerError, requireBulkApiUser } from "@/lib/api";
import { slugifyFileName } from "@/lib/bulk";
import {
  collectBatchZipFiles,
  listExcelBatchJobs,
  summarizeExcelBatch,
  type BatchZipScope,
} from "@/lib/excel-jobs";
import { downloadImageSource } from "@/lib/storage";
import { createZipStream, type ZipEntry } from "@/lib/zip";

export const runtime = "nodejs";
export const maxDuration = 300;

type RouteContext = { params: Promise<{ batchId: string }> };

function parseScope(value: string | null): BatchZipScope {
  if (value === "selected" || value === "approved") return value;
  return "all";
}

/**
 * ZIP export for an Excel batch: all generated images, a selected subset, or
 * approved images only. Files keep barcode-based paths (<folder>/<barcode>_<n>).
 */
export async function GET(request: Request, { params }: RouteContext) {
  const auth = await requireBulkApiUser();
  if (auth.response) return auth.response;
  const { batchId } = await params;

  let jobs;
  try {
    jobs = await listExcelBatchJobs(auth.userId, batchId);
  } catch (error) {
    logServerError("read excel batch for zip", error);
    return errorResponse("The Excel batch could not be loaded.", 500);
  }
  if (jobs.length === 0) return errorResponse("Excel batch not found.", 404);

  const url = new URL(request.url);
  const scope = parseScope(url.searchParams.get("scope"));
  const itemIds = (url.searchParams.get("itemIds") ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (scope === "selected" && itemIds.length === 0) {
    return errorResponse("Select at least one product to download.", 400, {
      code: "selection_required",
    });
  }

  let collected: ReturnType<typeof collectBatchZipFiles>;
  try {
    collected = collectBatchZipFiles(jobs, scope, itemIds);
  } catch (error) {
    logServerError("collect excel batch zip files", error);
    return errorResponse("The ZIP file could not be prepared.", 500);
  }
  const { files, manifest } = collected;
  if (files.length === 0) {
    const message =
      scope === "approved"
        ? "No approved images are ready to download yet. Approve at least one generated image first."
        : scope === "selected"
          ? "The selected products do not have generated images to download."
          : "No generated images are ready to download yet.";
    return errorResponse(message, 409, { code: "zip_empty" });
  }

  const summary = summarizeExcelBatch(jobs);
  const manifestLines = [
    `Excel barcode batch: ${summary.name}`,
    `Batch id: ${batchId}`,
    summary.fileName ? `Source file: ${summary.fileName}` : "",
    "",
    ...manifest,
  ].filter((line, index, lines) => !(line === "" && index > 0 && lines[index - 1] === ""));

  async function* entries(): AsyncGenerator<ZipEntry> {
    yield { name: "manifest.txt", buffer: Buffer.from(manifestLines.join("\n"), "utf8") };
    for (const file of files) {
      try {
        const source = await downloadImageSource(file.url);
        yield { name: file.name, buffer: source.buffer };
      } catch (error) {
        logServerError("read image for excel batch zip", error);
      }
    }
  }

  const filename = `weavevision-catalog-${scope}-${slugifyFileName(summary.name, "batch")}-${batchId.slice(-8)}.zip`;
  return new Response(createZipStream(entries), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
