import { requireBulkApiUser } from "@/lib/api";
import { buildSampleBarcodeTemplate } from "@/lib/excel-barcode";

export const runtime = "nodejs";

/** Downloadable sample Excel template with the required "Barcode" column. */
export async function GET() {
  const auth = await requireBulkApiUser();
  if (auth.response) return auth.response;

  const buffer = buildSampleBarcodeTemplate();
  return new Response(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="weavevision-barcode-sample.xlsx"',
      "Content-Length": String(buffer.byteLength),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
