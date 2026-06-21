import { test } from "node:test";
import assert from "node:assert/strict";
import {
  clamp01,
  clampBoxInFrame,
  isDegenerate,
  iou,
  normalizeDefect,
  dedupeDefects,
  postProcessDefects,
  reconcileVerdict,
} from "../lib/postprocess.ts";
import type { BBox, Defect } from "../lib/types.ts";

function box(x: number, y: number, w: number, h: number): BBox {
  return { x, y, width: w, height: h };
}
function defect(over: Partial<Defect> = {}): Defect {
  return {
    label: "d",
    type: "scratch",
    severity: "medium",
    confidence: 0.5,
    reasoning: "r",
    bbox: box(0.1, 0.1, 0.2, 0.2),
    ...over,
  };
}

test("clamp01 bounds and rejects non-finite", () => {
  assert.equal(clamp01(0.5), 0.5);
  assert.equal(clamp01(-3), 0);
  assert.equal(clamp01(2), 1);
  assert.equal(clamp01(NaN), 0);
  assert.equal(clamp01("x"), 0);
  assert.equal(clamp01(undefined), 0);
});

test("clampBoxInFrame keeps the box inside the unit frame", () => {
  // A box starting at 0.8 with width 0.5 would spill to 1.3 → width capped to 0.2.
  const b = clampBoxInFrame({ x: 0.8, y: 0.9, width: 0.5, height: 0.5 });
  assert.ok(b.x + b.width <= 1 + 1e-9);
  assert.ok(b.y + b.height <= 1 + 1e-9);
  assert.ok(Math.abs(b.width - 0.2) < 1e-9);
  assert.ok(Math.abs(b.height - 0.1) < 1e-9);
});

test("clampBoxInFrame handles missing/garbage input", () => {
  const b = clampBoxInFrame(undefined);
  assert.deepEqual(b, box(0, 0, 0, 0));
});

test("isDegenerate flags zero-area boxes", () => {
  assert.equal(isDegenerate(box(0.1, 0.1, 0.2, 0.2)), false);
  assert.equal(isDegenerate(box(0.1, 0.1, 0, 0.2)), true);
  assert.equal(isDegenerate(box(0.1, 0.1, 0.001, 0.2)), true);
});

test("iou is 1 for identical, 0 for disjoint, partial for overlap", () => {
  const a = box(0, 0, 0.4, 0.4);
  assert.equal(iou(a, a), 1);
  assert.equal(iou(a, box(0.9, 0.9, 0.1, 0.1)), 0);
  const partial = iou(box(0, 0, 0.4, 0.4), box(0.2, 0.2, 0.4, 0.4));
  assert.ok(partial > 0 && partial < 1);
});

test("normalizeDefect coerces bad fields to safe defaults", () => {
  const d = normalizeDefect({ severity: "apocalyptic", confidence: 5, bbox: { x: -1, y: 2, width: 0.5, height: 0.5 } });
  assert.equal(d.severity, "medium");
  assert.equal(d.confidence, 1);
  assert.equal(d.label, "Defect");
  assert.ok(d.bbox.x >= 0 && d.bbox.x <= 1);
});

test("dedupeDefects suppresses overlapping same-type, keeps higher confidence", () => {
  const strong = defect({ confidence: 0.9, bbox: box(0.1, 0.1, 0.3, 0.3) });
  const weakDup = defect({ confidence: 0.4, bbox: box(0.11, 0.11, 0.3, 0.3) }); // ~same box
  const out = dedupeDefects([weakDup, strong]);
  assert.equal(out.length, 1);
  assert.equal(out[0].confidence, 0.9);
});

test("dedupeDefects keeps overlapping boxes of DIFFERENT type", () => {
  const a = defect({ type: "scratch", bbox: box(0.1, 0.1, 0.3, 0.3) });
  const b = defect({ type: "dent", bbox: box(0.1, 0.1, 0.3, 0.3) });
  assert.equal(dedupeDefects([a, b]).length, 2);
});

test("postProcessDefects drops degenerate then dedupes", () => {
  const good = { label: "x", type: "crack", severity: "high", confidence: 0.8, reasoning: "", bbox: box(0.2, 0.2, 0.3, 0.3) };
  const zero = { label: "y", type: "crack", severity: "low", confidence: 0.9, reasoning: "", bbox: box(0.2, 0.2, 0, 0.3) };
  const dup = { label: "z", type: "crack", severity: "low", confidence: 0.3, reasoning: "", bbox: box(0.21, 0.21, 0.3, 0.3) };
  const out = postProcessDefects([good, zero, dup]);
  assert.equal(out.length, 1);
  assert.equal(out[0].type, "crack");
});

test("postProcessDefects tolerates non-array input", () => {
  assert.deepEqual(postProcessDefects(null), []);
  assert.deepEqual(postProcessDefects("nope"), []);
});

test("reconcileVerdict forces consistency", () => {
  const d = [defect()];
  assert.equal(reconcileVerdict("pass", d), "fail"); // defects but said pass
  assert.equal(reconcileVerdict("fail", []), "uncertain"); // fail but no defects
  assert.equal(reconcileVerdict("pass", []), "pass");
  assert.equal(reconcileVerdict("fail", d), "fail");
  assert.equal(reconcileVerdict("garbage", []), "uncertain");
});
