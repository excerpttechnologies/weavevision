import { errorResponse, logServerError, requireApiUser } from "@/lib/api";
import { slugifyFileName } from "@/lib/bulk";
import { sanitizeFolderSegment } from "@/lib/catalog-automation";
import { downloadImageSource } from "@/lib/storage";
import { getBulkJob, getGeneration } from "@/lib/store";
import { createZipStream, type ZipEntry } from "@/lib/zip";

export const runtime = "nodejs";
export const maxDuration = 300;

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: RouteContext) {
  const auth = await requireApiUser();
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
      const base = `${number}-${slugifyFileName(item.label, `product-${number}`)}`;
      const folderPrefix = item.sourceFolder ? `${sanitizeFolderSegment(item.sourceFolder)}/` : "";
      if (item.status !== "completed" || !item.generationId) {
        manifest.push(
          `${folderPrefix}${number}. ${item.label}: ${item.status.toUpperCase()}${item.error ? ` - ${item.error}` : ""}`,
        );
        continue;
      }
      const generation = await getGeneration(item.generationId, job.userId);
      if (!generation || generation.status !== "completed" || generation.generatedImageUrls.length === 0) {
        manifest.push(`${folderPrefix}${number}. ${item.label}: generated image is not available`);
        continue;
      }
      const fidelity = item.fidelityCheck?.checked
        ? ` · fidelity ${item.fidelityCheck.passed ? "passed" : "flagged"}`
        : "";
      manifest.push(
        `${folderPrefix}${number}. ${item.label}: ${generation.generatedImageUrls.length} image(s)${fidelity}`,
      );
      generation.generatedImageUrls.forEach((url, imageIndex) => {
        files.push({ name: `${folderPrefix}${base}-${imageIndex + 1}.jpg`, url });
      });
    }
  } catch (error) {
    logServerError("collect bulk zip files", error);
    return errorResponse("The ZIP file could not be prepared.", 500);
  }

  if (files.length === 0) {
    return errorResponse(
      "No completed images are ready to download yet. Wait for at least one product to finish.",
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

  const filename = `weavevision-catalog-${slugifyFileName(job.name, "catalog")}-${job.id.slice(-8)}.zip`;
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
