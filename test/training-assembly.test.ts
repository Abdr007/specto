// Phase 3 dataset assembly: the join from corrections + inspected pixels + references
// into a normal/anomaly split. Pure buildDataset, no DB.

import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDataset } from "../lib/training-assembly.ts";
import type { FeedbackRecord, InspectionRecord } from "../lib/types.ts";

function insp(id: string, imageRef: string): InspectionRecord {
  return {
    id,
    profileId: "p1",
    imageRef,
    instruction: "",
    result: { verdict: "fail", summary: "", defects: [], model: "m", latencyMs: 1, referenceCount: 0 },
    backend: "vlm",
    createdAt: "t",
  };
}

function corr(decision: "confirm" | "reject", inspectionId?: string): FeedbackRecord {
  return { ts: "t", instruction: "", decision, inspectionId, defectType: "crack", bbox: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 } };
}

test("references seed the normal class; confirms→anomaly, rejects→normal hard-negatives", () => {
  const inspections = new Map([
    ["i1", insp("i1", "img_a.jpg")],
    ["i2", insp("i2", "img_b.jpg")],
  ]);
  const corrections = [corr("confirm", "i1"), corr("reject", "i2")];
  const ds = buildDataset("p1", "Caps", corrections, inspections, ["data:image/png;base64,AAA"]);

  assert.equal(ds.anomaly.length, 1);
  assert.equal(ds.anomaly[0].source, "confirmed-defect");
  assert.equal(ds.anomaly[0].ref, "img_a.jpg");
  assert.deepEqual(ds.anomaly[0].bbox, { x: 0.1, y: 0.1, width: 0.2, height: 0.2 });

  // normal = 1 reference + 1 false-alarm
  assert.equal(ds.normal.length, 2);
  assert.equal(ds.normal.filter((n) => n.source === "reference").length, 1);
  assert.equal(ds.normal.filter((n) => n.source === "false-alarm").length, 1);

  assert.deepEqual(ds.counts, { references: 1, falseAlarms: 1, confirmedDefects: 1, unresolved: 0 });
  assert.equal(ds.readiness.trainable, true);
});

test("corrections with no resolvable image are counted unresolved and skipped", () => {
  const inspections = new Map<string, InspectionRecord>();
  const corrections = [corr("confirm", "missing"), corr("confirm")]; // no inspectionId on 2nd
  const ds = buildDataset("p1", "Caps", corrections, inspections, []);
  assert.equal(ds.anomaly.length, 0);
  assert.equal(ds.counts.unresolved, 2);
  assert.equal(ds.readiness.trainable, false); // no normals at all
  assert.ok(ds.readiness.warnings.some((w) => /No normal images/.test(w)));
});

test("single normal warns about leave-one-out calibration", () => {
  const ds = buildDataset("p1", "Caps", [], new Map(), ["data:image/png;base64,AAA"]);
  assert.equal(ds.readiness.trainable, true);
  assert.ok(ds.readiness.warnings.some((w) => /leave-one-out|one normal/i.test(w)));
});
