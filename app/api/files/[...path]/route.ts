import { contentTypeForKey, readLocalImage } from "@/lib/storage";

export const runtime = "nodejs";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const { path } = await params;
  const key = path.join("/");
  if (!key || key.includes("..")) {
    return new Response("Not found", { status: 404 });
  }
  try {
    const buffer = await readLocalImage(key);
    return new Response(new Uint8Array(buffer), {
      headers: {
        "content-type": contentTypeForKey(key),
        "cache-control": "public, max-age=31536000, immutable",
        "content-length": String(buffer.byteLength),
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
