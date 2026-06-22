// Phase 4 routing: the trained-prediction → InspectionResult mapping. Pure logic,
// constructed fixtures (no images, no network).

import { test } from "node:test";
import assert from "node:assert/strict";
import { trainedToResult } from "../lib/inspect.ts";
import type { Defect } from "../lib/types.ts";

const defect = (): Defect => ({
  label: "Anomaly",
  type: "anomaly",
  severity: "high",
  confidence: 0.9,
  reasoning: "region distant from normal",
  bbox: { x: 0.5, y: 0.1, width: 0.2, height: 0.2 },
});

test("fail prediction → fail verdict, count summary, trained model tag", () => {
  const r = trainedToResult({ score: 12, verdict: "fail", confidence: 0.9, defects: [defect()] }, "fallback", 7);
  assert.equal(r.verdict, "fail");
  assert.match(r.summary, /1 anomaly region\b/);
  assert.equal(r.model, "trained:fallback");
  assert.equal(r.latencyMs, 7);
  assert.equal(r.referenceCount, 0);
});

test("clean prediction → pass verdict", () => {
  const r = trainedToResult({ score: 1, verdict: "pass", confidence: 0.8, defects: [] }, "patchcore", 3);
  assert.equal(r.verdict, "pass");
  assert.match(r.summary, /No anomalies/);
});

test("verdict is reconciled against defects (pass + defects → fail)", () => {
  const r = trainedToResult({ score: 9, verdict: "pass", confidence: 0.5, defects: [defect()] }, "fallback", 1);
  assert.equal(r.verdict, "fail"); // reconcileVerdict overrides the contradictory 'pass'
});
