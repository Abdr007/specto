// Browser-only image normalization. Runs before upload so the model always gets
// a sane payload: bounded resolution (faster + cheaper + within API limits), EXIF
// rotation baked in (phone photos render upright), and a uniform JPEG encoding.

/** Longest edge we send to the model. Anthropic downsamples past ~1568px anyway. */
const MAX_EDGE = 1568;
const JPEG_QUALITY = 0.85;

/**
 * Downscale + re-encode an image File to a JPEG data URL. Resolves to the original
 * via FileReader if the canvas pipeline is unavailable (very old browsers / SSR).
 */
export async function downscaleImage(file: File): Promise<string> {
  if (typeof document === "undefined") return readAsDataURL(file);
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      bitmap.close();
      return readAsDataURL(file);
    }
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();
    return canvas.toDataURL("image/jpeg", JPEG_QUALITY);
  } catch {
    // createImageBitmap can reject on some formats/permissions — fall back cleanly.
    return readAsDataURL(file);
  }
}

function readAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read image."));
    reader.readAsDataURL(file);
  });
}
