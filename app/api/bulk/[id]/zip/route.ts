import { errorResponse, logServerError, requireBulkApiUser } from "@/lib/api";
import { slugifyFileName } from "@/lib/bulk";
import {
  approvedFolderSegment,
  approvedImageFileName,
  approvedImageUrls,
  rejectionReasonLabel,
} from "@/lib/catalog-review";
import { downloadImageSource } from "@/lib/storage";
import { getBulkJob } from "@/lib/store";
import { createZipStream, type ZipEntry } from "@/lib/zip";

export const runtime = "nodejs";
export const maxDuration = 300;

type RouteContext = { params: Promise<{ id: string }> };

/**
 * Approved-only catalog export. Only products marked APPROVED are included in
 * the ZIP; rejected and unreviewed images are listed in manifest.txt but their
 * files are not exported. Approved files keep the barcode naming rules:
 * FABRICS 4A1765_1.JPG · SAREES 5A2081_1.JPG, 5A2081_2.JPG, ...
 */
export async function GET(_request: Request, { params }: RouteContext) {
  const auth = await requireBulkApiUser();
  if (auth.response) return auth.response;
  const { id } = await params;

  let job;
  try {
    job = await getBulkJob(id, auth.userId);
  } catch (error) {
    logServerError("read bulk job for zip", error);
    return errorResponse("The bulk job could not be loaded.", 500);
  }
  if (!job) return errorResponse("Bulk job not found.", 404);

  type ZipFile = { name: string; url: string };
  const files: ZipFile[] = [];
  const manifest: string[] = [
    `Bulk catalog: ${job.name}`,
    `Job id: ${job.id}`,
    `Created: ${job.createdAt}`,
    `Status: ${job.status}`,
    `Template: ${job.templateName}`,
    `Model or mannequin: ${job.settings.subjectName ?? job.input.subjectId}`,
    `Background: ${job.settings.backgroundName ?? job.input.backgroundId}`,
    `Pose: ${job.settings.poseName ?? job.input.poseId}`,
    `Quality: ${job.settings.qualityLabel} · ${job.settings.aspectRatio} · ${job.settings.count} image(s) per product`,
    "",
    "APPROVED images only. Rejected and unreviewed images are excluded from this export.",
    "AI-generated images. A human must check every image against the real product before publishing.",
    "",
  ];
  if (job.automation) {
    manifest.push(
      `Source: Cloudflare R2 (${job.automation.folders.join(", ")})`,
      `Presentation: ${job.automation.presentation}`,
      `Processing mode: ${job.automation.processingMode}`,
      `Maximum generation budget: ${job.automation.maxBudgetUsd.toFixed(2)} USD`,
      "Generated images are stored folder-wise under outputs/<folder>/. Source R2 images are unchanged.",
      "",
    );
  }
  manifest.push("Products:");

  try {
    for (const item of job.items) {
      const number = String(item.index + 1).padStart(2, "0");
      const folderPrefix = item.sourceFolder ? `${approvedFolderSegment(item.sourceFolder)}/` : "";
      const barcode = item.barcode?.trim() || `product-${item.index + 1}`;
      const urls = approvedImageUrls(item);

      if (item.reviewStatus !== "approved" || urls.length === 0) {
        const statusLabel =
          item.reviewStatus === "rejected"
            ? `REJECTED${item.rejectionReason ? ` (${rejectionReasonLabel(item.rejectionReason)})` : ""}${item.rejectionNote ? ` - ${item.rejectionNote}` : ""}`
            : item.status === "completed"
              ? "PENDING REVIEW (excluded from export)"
              : `${item.status.toUpperCase()}${item.error ? ` - ${item.error}` : ""}`;
        manifest.push(`${folderPrefix}${number}. ${barcode} (${item.label}): ${statusLabel}`);
        continue;
      }

      const fidelity = item.fidelityCheck?.checked
        ? ` · fidelity ${item.fidelityCheck.passed ? "passed" : "flagged"}`
        : "";
      manifest.push(`${folderPrefix}${number}. ${barcode} (${item.label}): APPROVED · ${urls.length} image(s)${fidelity}`);
      urls.forEach((url, imageIndex) => {
        files.push({ name: `${folderPrefix}${approvedImageFileName(item, imageIndex)}`, url });
      });
    }
  } catch (error) {
    logServerError("collect bulk zip files", error);
    return errorResponse("The ZIP file could not be prepared.", 500);
  }

  if (files.length === 0) {
    return errorResponse(
      "No approved images are ready to download yet. Approve at least one generated image first.",
      409,
      { code: "zip_empty" },
    );
  }

  async function* entries(): AsyncGenerator<ZipEntry> {
    yield { name: "manifest.txt", buffer: Buffer.from(manifest.join("\n"), "utf8") };
    for (const file of files) {
      try {
        const source = await downloadImageSource(file.url);
        yield { name: file.name, buffer: source.buffer };
      } catch (error) {
        logServerError("read image for bulk zip", error);
      }
    }
  }

  const filename = `weavevision-approved-${slugifyFileName(job.name, "catalog")}-${job.id.slice(-8)}.zip`;
  const stream = createZipStream(entries);

  return new Response(stream, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
