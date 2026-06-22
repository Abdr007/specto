// Blob store for inspected pixels — the capture half of the learning loop.
//
// MVP storage is the local filesystem (data/images/). The interface is deliberately
// minimal and key-based so promoting it to S3/R2 in Phase 2 is a swap behind these
// functions — nothing that calls put()/get() needs to change.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";

const IMAGES_DIR = path.join(process.cwd(), "data", "images");

// Mirror the media types the inspection pipeline already accepts.
const EXT_BY_MEDIA: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};
const MEDIA_BY_EXT: Record<string, string> = Object.fromEntries(
  Object.entries(EXT_BY_MEDIA).map(([media, ext]) => [ext, media])
);

/** Guard against a malformed/oversized payload reaching the disk. ~6MB decoded. */
const MAX_IMAGE_B64_CHARS = 8_200_000;

/** Parse a data URL into its media type + base64 payload. Throws on a bad shape. */
function parseDataUrl(dataUrl: string): { mediaType: string; data: string } {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s.exec(dataUrl);
  if (!match) throw new Error("Image must be a base64 data URL (data:image/...;base64,...).");
  return { mediaType: match[1], data: match[2] };
}

/**
 * Persist a base64 image data URL and return its storage key (e.g. "img_<uuid>.jpg").
 * The key — never the bytes — is what gets recorded against an inspection.
 */
export async function putImageFromDataUrl(dataUrl: string): Promise<string> {
  if (typeof dataUrl !== "string" || dataUrl.length > MAX_IMAGE_B64_CHARS) {
    throw new Error("Image payload is missing or too large to store.");
  }
  const { mediaType, data } = parseDataUrl(dataUrl);
  const ext = EXT_BY_MEDIA[mediaType];
  if (!ext) throw new Error(`Unsupported image type for storage: ${mediaType}`);

  const key = `img_${randomUUID()}.${ext}`;
  await mkdir(IMAGES_DIR, { recursive: true });
  await writeFile(path.join(IMAGES_DIR, key), Buffer.from(data, "base64"));
  return key;
}

/** Reject keys that try to escape the images dir (defense-in-depth on a stored key). */
function safeKey(key: string): string {
  if (!/^img_[A-Za-z0-9-]+\.(jpg|png|webp|gif)$/.test(key)) {
    throw new Error("Invalid image key.");
  }
  return key;
}

/** Read a stored image back as bytes + media type. Used by Phase 3 to assemble datasets. */
export async function getImage(key: string): Promise<{ data: Buffer; mediaType: string }> {
  const safe = safeKey(key);
  const ext = safe.split(".").pop()!;
  const data = await readFile(path.join(IMAGES_DIR, safe));
  return { data, mediaType: MEDIA_BY_EXT[ext] };
}

/**
 * Resolve a training-image ref to raw base64 (no data-URL prefix) for the trainer
 * sidecar. Handles both storage forms: a blob key (img_…) or an inline data URL
 * (profile references are stored as data URLs as of Phase 2).
 */
export async function resolveImageBase64(ref: string): Promise<{ base64: string; mediaType: string }> {
  if (ref.startsWith("data:")) {
    const { mediaType, data } = parseDataUrl(ref);
    return { base64: data, mediaType };
  }
  const { data, mediaType } = await getImage(ref);
  return { base64: data.toString("base64"), mediaType };
}
