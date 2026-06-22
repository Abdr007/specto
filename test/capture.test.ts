// Phase 1 (close-the-loop) capture: blob-store guards + inspection-log parsing.
// Covers the rejection paths that never touch disk, so the suite stays hermetic.

import { test } from "node:test";
import assert from "node:assert/strict";
import { putImageFromDataUrl, getImage } from "../lib/store/blob.ts";

test("putImageFromDataUrl rejects non-data-URLs", async () => {
  await assert.rejects(() => putImageFromDataUrl("https://example.com/x.png"), /base64 data URL/);
});

test("putImageFromDataUrl rejects unsupported media types", async () => {
  await assert.rejects(
    () => putImageFromDataUrl("data:image/tiff;base64,AAAA"),
    /Unsupported image type/
  );
});

test("putImageFromDataUrl rejects an oversized payload", async () => {
  const huge = "data:image/png;base64," + "A".repeat(8_200_001);
  await assert.rejects(() => putImageFromDataUrl(huge), /too large/);
});

test("getImage rejects keys that escape the images dir", async () => {
  await assert.rejects(() => getImage("../../etc/passwd"), /Invalid image key/);
  await assert.rejects(() => getImage("img_x.exe"), /Invalid image key/);
});
