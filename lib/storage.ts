import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fetchRemoteImage } from "./image";

const UPLOAD_DIR = path.join(process.cwd(), ".data", "uploads");

export type StoredImage = {
  key: string;
  url: string;
};

function r2Config() {
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  const bucket = process.env.R2_BUCKET_NAME?.trim();
  const publicBase = process.env.R2_PUBLIC_BASE_URL?.trim().replace(/\/$/, "");
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket || !publicBase) return null;
  return { accountId, accessKeyId, secretAccessKey, bucket, publicBase };
}

export function storageMode(): "r2" | "local" {
  return r2Config() ? "r2" : "local";
}

export function r2Endpoint(accountId: string) {
  return `https://${accountId}.r2.cloudflarestorage.com`;
}

async function r2Client() {
  const config = r2Config();
  if (!config) throw new Error("R2 is not configured.");
  const { S3Client } = await import("@aws-sdk/client-s3");
  return {
    config,
    client: new S3Client({
      region: "auto",
      endpoint: r2Endpoint(config.accountId),
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
    }),
  };
}

export async function saveImage(
  buffer: Buffer,
  extension: string,
  contentType: string,
  prefix = "products",
): Promise<StoredImage> {
  const key = `${prefix}/${Date.now()}-${crypto.randomUUID()}.${extension}`;
  const config = r2Config();

  if (config) {
    const { client } = await r2Client();
    const { PutObjectCommand } = await import("@aws-sdk/client-s3");
    await client.send(
      new PutObjectCommand({
        Bucket: config.bucket,
        Key: key,
        Body: buffer,
        ContentType: contentType,
        CacheControl: "public, max-age=31536000, immutable",
      }),
    );
    return { key, url: `${config.publicBase}/${key}` };
  }

  const filePath = path.join(UPLOAD_DIR, key);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, buffer);
  return { key, url: `/api/files/${key}` };
}

function extensionForContentType(contentType: string): string {
  if (contentType === "image/png") return "png";
  if (contentType === "image/webp") return "webp";
  return "jpg";
}

export function contentTypeForKey(key: string): string {
  if (key.endsWith(".png")) return "image/png";
  if (key.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

export async function readLocalImage(key: string): Promise<Buffer> {
  const normalized = path.normalize(key).replace(/^(\.\.(\/|\\|$))+/, "");
  const filePath = path.join(UPLOAD_DIR, normalized);
  const relative = path.relative(UPLOAD_DIR, filePath);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("Invalid file path.");
  }
  return fs.readFile(filePath);
}

export function localKeyFromUrl(url: string): string | null {
  if (url.startsWith("/api/files/")) return decodeURIComponent(url.slice("/api/files/".length));
  return null;
}

async function readR2Image(key: string): Promise<Buffer> {
  const { client, config } = await r2Client();
  const { GetObjectCommand } = await import("@aws-sdk/client-s3");
  const result = await client.send(new GetObjectCommand({ Bucket: config.bucket, Key: key }));
  if (!result.Body) throw new Error("The stored image is empty.");
  const bytes = await result.Body.transformToByteArray();
  return Buffer.from(bytes);
}

const MODELS_DIR = path.join(process.cwd(), "public", "models");

/**
 * Built-in model profiles keep their reusable reference image in public/models.
 * Only a plain file name inside that folder is accepted.
 */
export async function readModelReferenceImage(url: string): Promise<{
  buffer: Buffer;
  contentType: string;
  extension: string;
} | null> {
  if (!url.startsWith("/models/")) return null;
  const name = path.basename(url);
  if (!/^[a-z0-9-]+\.(jpg|jpeg|png|webp)$/i.test(name)) return null;
  try {
    const buffer = await fs.readFile(path.join(MODELS_DIR, name));
    const contentType = contentTypeForKey(name);
    return { buffer, contentType, extension: extensionForContentType(contentType) };
  } catch {
    return null;
  }
}

export async function downloadImageSource(url: string): Promise<{
  buffer: Buffer;
  contentType: string;
  extension: string;
}> {
  const localKey = localKeyFromUrl(url);
  if (localKey) {
    const buffer = await readLocalImage(localKey);
    const contentType = contentTypeForKey(localKey);
    return { buffer, contentType, extension: extensionForContentType(contentType) };
  }

  const config = r2Config();
  if (config && url.startsWith(`${config.publicBase}/`)) {
    const key = url.slice(config.publicBase.length + 1);
    const buffer = await readR2Image(key);
    const contentType = contentTypeForKey(key);
    return { buffer, contentType, extension: extensionForContentType(contentType) };
  }

  const remote = await fetchRemoteImage(url);
  return {
    ...remote,
    extension: extensionForContentType(remote.contentType),
  };
}

export async function deleteImageByUrl(url: string | undefined | null): Promise<void> {
  if (!url) return;
  const localKey = localKeyFromUrl(url);
  if (localKey) {
    try {
      const normalized = path.normalize(localKey);
      const filePath = path.join(UPLOAD_DIR, normalized);
      const relative = path.relative(UPLOAD_DIR, filePath);
      if (!relative.startsWith("..") && !path.isAbsolute(relative)) {
        await fs.unlink(filePath);
      }
    } catch {
      // Deleting a missing file is not an error for the caller.
    }
    return;
  }
  const config = r2Config();
  if (config && url.startsWith(`${config.publicBase}/`)) {
    const key = url.slice(config.publicBase.length + 1);
    try {
      const { client } = await r2Client();
      const { DeleteObjectCommand } = await import("@aws-sdk/client-s3");
      await client.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: key }));
    } catch {
      // Keep history usable even if remote cleanup fails.
    }
  }
}
