import dns from "node:dns/promises";
import net from "node:net";
import sharp from "sharp";

export const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
export const MAX_SOURCE_DIMENSION = 2048;

export type ProcessedImage = {
  buffer: Buffer;
  contentType: string;
  extension: "jpg" | "png" | "webp";
  width: number;
  height: number;
  previewBuffer: Buffer;
};

export class ImageValidationError extends Error {}

export async function processImage(buffer: Buffer): Promise<ProcessedImage> {
  if (!buffer.length) throw new ImageValidationError("The image file is empty.");
  if (buffer.length > MAX_UPLOAD_BYTES) {
    throw new ImageValidationError("The image is larger than 20 MB.");
  }

  let metadata: { format?: string; width?: number; height?: number; hasAlpha?: boolean };
  try {
    metadata = await sharp(buffer, { failOn: "error" }).metadata();
  } catch {
    throw new ImageValidationError("This file is not a valid image.");
  }

  if (!metadata.format || !["jpeg", "jpg", "png", "webp"].includes(metadata.format)) {
    throw new ImageValidationError("Use a JPG, PNG or WebP image.");
  }
  if (!metadata.width || !metadata.height) {
    throw new ImageValidationError("The image size could not be read.");
  }
  if ((metadata.width ?? 0) < 64 || (metadata.height ?? 0) < 64) {
    throw new ImageValidationError("The image is too small. Use at least 64 × 64 pixels.");
  }

  const keepAlpha = metadata.format === "png" && metadata.hasAlpha;
  const pipeline = sharp(buffer, { failOn: "error" })
    .rotate()
    .resize({
      width: MAX_SOURCE_DIMENSION,
      height: MAX_SOURCE_DIMENSION,
      fit: "inside",
      withoutEnlargement: true,
    });

  const output = keepAlpha
    ? await pipeline.png({ compressionLevel: 9 }).toBuffer({ resolveWithObject: true })
    : await pipeline
        .flatten({ background: "#ffffff" })
        .jpeg({ quality: 94, mozjpeg: true })
        .toBuffer({ resolveWithObject: true });

  const previewBuffer = await sharp(output.data)
    .resize({ width: 640, height: 640, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 82 })
    .toBuffer();

  return {
    buffer: output.data,
    contentType: keepAlpha ? "image/png" : "image/jpeg",
    extension: keepAlpha ? "png" : "jpg",
    width: output.info.width,
    height: output.info.height,
    previewBuffer,
  };
}

function isPrivateIpv4(address: string): boolean {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part))) return true;
  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224
  );
}

function isPrivateAddress(address: string): boolean {
  if (net.isIPv4(address)) return isPrivateIpv4(address);
  if (net.isIPv6(address)) {
    const normalized = address.toLowerCase();
    return (
      normalized === "::1" ||
      normalized === "::" ||
      normalized.startsWith("fc") ||
      normalized.startsWith("fd") ||
      normalized.startsWith("fe80") ||
      normalized.startsWith("::ffff:127.") ||
      normalized.startsWith("::ffff:10.") ||
      normalized.startsWith("::ffff:192.168.")
    );
  }
  return true;
}

export async function assertPublicUrl(rawUrl: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new ImageValidationError("The image URL is not valid.");
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new ImageValidationError("Only http and https image URLs are allowed.");
  }
  if (url.username || url.password) {
    throw new ImageValidationError("The image URL cannot contain credentials.");
  }
  const hostname = url.hostname.toLowerCase();
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw new ImageValidationError("Local and private image URLs are not allowed.");
  }
  if (net.isIP(hostname)) {
    if (isPrivateAddress(hostname)) {
      throw new ImageValidationError("Private image URLs are not allowed.");
    }
    return url;
  }
  try {
    const records = await dns.lookup(hostname, { all: true });
    if (!records.length || records.some((record) => isPrivateAddress(record.address))) {
      throw new ImageValidationError("Private image URLs are not allowed.");
    }
  } catch (error) {
    if (error instanceof ImageValidationError) throw error;
    throw new ImageValidationError("The image host could not be resolved.");
  }
  return url;
}

async function readBodyWithLimit(response: Response, limit = MAX_UPLOAD_BYTES): Promise<Buffer> {
  const contentLength = Number(response.headers.get("content-length") ?? 0);
  if (contentLength > limit) throw new ImageValidationError("The image is larger than 20 MB.");
  if (!response.body) throw new ImageValidationError("The image response was empty.");

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new ImageValidationError("The image is larger than 20 MB.");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export async function fetchRemoteImage(rawUrl: string): Promise<{
  buffer: Buffer;
  contentType: string;
}> {
  let currentUrl = rawUrl;
  for (let redirects = 0; redirects < 4; redirects += 1) {
    const url = await assertPublicUrl(currentUrl);
    let response: Response;
    try {
      response = await fetch(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(25_000),
        headers: { "user-agent": "WovenAIStudio/1.0" },
      });
    } catch {
      throw new ImageValidationError("The image could not be downloaded.");
    }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location) throw new ImageValidationError("The image link redirected incorrectly.");
      currentUrl = new URL(location, url).toString();
      continue;
    }
    if (!response.ok) {
      throw new ImageValidationError(`The image URL returned HTTP ${response.status}.`);
    }
    const contentType = (response.headers.get("content-type") ?? "").split(";")[0].trim();
    if (!ALLOWED_IMAGE_TYPES.includes(contentType as (typeof ALLOWED_IMAGE_TYPES)[number])) {
      throw new ImageValidationError("The URL must point to a JPG, PNG or WebP image.");
    }
    const buffer = await readBodyWithLimit(response);
    return { buffer, contentType };
  }
  throw new ImageValidationError("The image URL redirected too many times.");
}
