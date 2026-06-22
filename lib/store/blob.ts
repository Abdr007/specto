// Blob store for inspected pixels — dual backend, async.
//
// Selected by env: when S3_BUCKET is set we use S3 (also works with Cloudflare R2 /
// MinIO via S3_ENDPOINT); otherwise the local filesystem (data/images/). The
// key-based interface is identical for both, so callers don't change.

import { mkdir, readFile, writeFile, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";

const IMAGES_DIR = path.join(process.cwd(), "data", "images");
const S3_BUCKET = process.env.S3_BUCKET || "";

const EXT_BY_MEDIA: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};
const MEDIA_BY_EXT: Record<string, string> = Object.fromEntries(
  Object.entries(EXT_BY_MEDIA).map(([media, ext]) => [ext, media])
);

/** Guard against a malformed/oversized payload reaching storage. ~6MB decoded. */
const MAX_IMAGE_B64_CHARS = 8_200_000;

function parseDataUrl(dataUrl: string): { mediaType: string; data: string } {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s.exec(dataUrl);
  if (!match) throw new Error("Image must be a base64 data URL (data:image/...;base64,...).");
  return { mediaType: match[1], data: match[2] };
}

/** Reject keys that try to escape the namespace (defense-in-depth on a stored key). */
function safeKey(key: string): string {
  if (!/^img_[A-Za-z0-9-]+\.(jpg|png|webp|gif)$/.test(key)) {
    throw new Error("Invalid image key.");
  }
  return key;
}

// ── S3 backend (lazy) ─────────────────────────────────────────────────────────

let _s3: { client: any; bucket: string; prefix: string } | null = null;

async function s3() {
  if (_s3) return _s3;
  const { S3Client } = await import("@aws-sdk/client-s3");
  const endpoint = process.env.S3_ENDPOINT || undefined;
  const client = new S3Client({
    region: process.env.S3_REGION || "us-east-1",
    endpoint,
    forcePathStyle: !!endpoint, // R2 / MinIO need path-style addressing
    credentials:
      process.env.S3_ACCESS_KEY_ID && process.env.S3_SECRET_ACCESS_KEY
        ? { accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY }
        : undefined, // else fall back to the AWS default credential chain
  });
  _s3 = { client, bucket: S3_BUCKET, prefix: process.env.S3_PREFIX || "images/" };
  return _s3;
}

// ── public API ────────────────────────────────────────────────────────────────

/** Persist a base64 image data URL; returns its storage key (e.g. "img_<uuid>.jpg"). */
export async function putImageFromDataUrl(dataUrl: string): Promise<string> {
  if (typeof dataUrl !== "string" || dataUrl.length > MAX_IMAGE_B64_CHARS) {
    throw new Error("Image payload is missing or too large to store.");
  }
  const { mediaType, data } = parseDataUrl(dataUrl);
  const ext = EXT_BY_MEDIA[mediaType];
  if (!ext) throw new Error(`Unsupported image type for storage: ${mediaType}`);
  const key = `img_${randomUUID()}.${ext}`;
  const body = Buffer.from(data, "base64");

  if (S3_BUCKET) {
    const { client, bucket, prefix } = await s3();
    const { PutObjectCommand } = await import("@aws-sdk/client-s3");
    await client.send(new PutObjectCommand({ Bucket: bucket, Key: prefix + key, Body: body, ContentType: mediaType }));
  } else {
    await mkdir(IMAGES_DIR, { recursive: true });
    await writeFile(path.join(IMAGES_DIR, key), body);
  }
  return key;
}

/** Read a stored image back as bytes + media type. */
export async function getImage(key: string): Promise<{ data: Buffer; mediaType: string }> {
  const safe = safeKey(key);
  const ext = safe.split(".").pop()!;
  const mediaType = MEDIA_BY_EXT[ext];

  if (S3_BUCKET) {
    const { client, bucket, prefix } = await s3();
    const { GetObjectCommand } = await import("@aws-sdk/client-s3");
    const res = await client.send(new GetObjectCommand({ Bucket: bucket, Key: prefix + safe }));
    const bytes = await res.Body.transformToByteArray();
    return { data: Buffer.from(bytes), mediaType };
  }
  const data = await readFile(path.join(IMAGES_DIR, safe));
  return { data, mediaType };
}

/** Delete one stored image (best-effort). Used by account/data deletion. */
export async function deleteImage(key: string): Promise<void> {
  const safe = safeKey(key);
  if (S3_BUCKET) {
    const { client, bucket, prefix } = await s3();
    const { DeleteObjectCommand } = await import("@aws-sdk/client-s3");
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: prefix + safe }));
  } else {
    await unlink(path.join(IMAGES_DIR, safe)).catch(() => {});
  }
}

/**
 * Resolve a training-image ref to raw base64 (no data-URL prefix) for the trainer
 * sidecar. Handles a blob key (img_…) or an inline data URL.
 */
export async function resolveImageBase64(ref: string): Promise<{ base64: string; mediaType: string }> {
  if (ref.startsWith("data:")) {
    const { mediaType, data } = parseDataUrl(ref);
    return { base64: data, mediaType };
  }
  const { data, mediaType } = await getImage(ref);
  return { base64: data.toString("base64"), mediaType };
}
