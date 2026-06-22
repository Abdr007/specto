// Per-minute sliding-window rate limiter logic. Pure (injected clock), no DB.

import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRate, _resetRateLimiter } from "../lib/ratelimit.ts";

test("allows up to the limit, then blocks within the window", () => {
  _resetRateLimiter();
  const t = 1_000_000;
  for (let i = 0; i < 3; i++) {
    assert.equal(checkRate("k", 3, t + i).ok, true, `req ${i + 1} should pass`);
  }
  const blocked = checkRate("k", 3, t + 3);
  assert.equal(blocked.ok, false);
  assert.ok(blocked.retryAfterMs > 0 && blocked.retryAfterMs <= 60_000);
});

test("window slides — requests allowed again after 60s", () => {
  _resetRateLimiter();
  const t = 5_000_000;
  checkRate("k", 1, t);
  assert.equal(checkRate("k", 1, t + 1000).ok, false, "blocked inside window");
  assert.equal(checkRate("k", 1, t + 60_001).ok, true, "allowed after window");
});

test("limits are independent per key", () => {
  _resetRateLimiter();
  const t = 9_000_000;
  assert.equal(checkRate("a", 1, t).ok, true);
  assert.equal(checkRate("a", 1, t).ok, false);
  assert.equal(checkRate("b", 1, t).ok, true, "different key unaffected");
});
