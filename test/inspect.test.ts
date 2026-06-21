import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDataUrl } from "../lib/inspect.ts";

test("parseDataUrl extracts media type and base64 payload", () => {
  const { mediaType, data } = parseDataUrl("data:image/png;base64,AAAB");
  assert.equal(mediaType, "image/png");
  assert.equal(data, "AAAB");
});

test("parseDataUrl rejects non-data-URLs", () => {
  assert.throws(() => parseDataUrl("https://example.com/a.png"));
  assert.throws(() => parseDataUrl("not a url"));
});
