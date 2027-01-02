import { NextResponse } from "next/server";
import { errorResponse, logServerError, requireBulkApiUser } from "@/lib/api";
import { CATALOG_R2_PREFIX } from "@/lib/catalog-automation";
import { erpCatalogStatus } from "@/lib/erp";
import { CatalogR2Error, listCatalogFolders } from "@/lib/r2-catalog";
import { isR2Configured } from "@/lib/storage";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET() {
  const auth = await requireBulkApiUser();
  if (auth.response) return auth.response;

  const erp = await erpCatalogStatus();

  if (!isR2Configured()) {
    return NextResponse.json({
      r2Configured: false,
      prefix: CATALOG_R2_PREFIX,
      folders: [],
      erp,
      message:
        "Cloudflare R2 is not configured on the server. Set R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME and R2_ENDPOINT or R2_ACCOUNT_ID plus the public URL, then restart the app and worker.",
    });
  }

  try {
    const listing = await listCatalogFolders(auth.userId);
    return NextResponse.json({
      r2Configured: true,
      prefix: CATALOG_R2_PREFIX,
      folders: listing.folders,
      erp: listing.erp,
    });
  } catch (error) {
    logServerError("list R2 catalog folders", error);
    if (error instanceof CatalogR2Error) {
      return errorResponse(error.message, 503, { code: "r2_not_configured" });
    }
    return errorResponse(
      "The Cloudflare R2 folders could not be loaded. Check the bucket credentials and try again.",
      502,
    );
  }
}
