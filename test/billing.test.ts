// Plan limits — Pro must grant strictly more than Free for both billable actions.

import { test } from "node:test";
import assert from "node:assert/strict";
import { limitFor, PLANS } from "../lib/billing.ts";

test("Pro grants more than Free for inspect and train", () => {
  assert.ok(limitFor("pro", "inspect") > limitFor("free", "inspect"));
  assert.ok(limitFor("pro", "train") > limitFor("free", "train"));
});

test("limits are positive finite numbers", () => {
  for (const plan of ["free", "pro"] as const) {
    for (const action of ["inspect", "train"] as const) {
      const n = limitFor(plan, action);
      assert.ok(Number.isFinite(n) && n > 0, `${plan}/${action} = ${n}`);
    }
  }
});

test("PLANS has Free and Pro with names", () => {
  assert.equal(PLANS.free.name, "Free");
  assert.equal(PLANS.pro.name, "Pro");
});
