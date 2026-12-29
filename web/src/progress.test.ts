import assert from "node:assert/strict";
import { test } from "node:test";
import { SEAL_MARGIN } from "@fx-markets/client";
import { betProgress, sealingProgress } from "./progress.ts";

const m = { closeAt: 1_000 };

test("a placed bet stays sealed until the key is out", () => {
  assert.deepEqual(betProgress(m, { step: "sealed" }, 999), { done: 2 });
  assert.deepEqual(betProgress(m, { step: "sealed" }, 1_000 + SEAL_MARGIN - 1), { done: 2 });
  assert.deepEqual(betProgress(m, { step: "openable" }, 1_000 + SEAL_MARGIN), { done: 3 });
  assert.deepEqual(betProgress(m, { step: "waiting" }, 2_000), { done: 3 });
});

test("the last step says how it ended", () => {
  assert.deepEqual(betProgress(m, { step: "lost" }, 9_000), { done: 4, end: "lost" });
  assert.deepEqual(betProgress(m, { step: "paid", amount: 1n, refund: false }, 9_000), { done: 4, end: "paid" });
  assert.deepEqual(betProgress(m, { step: "paid", amount: 1n, refund: true }, 9_000), { done: 4, end: "back" });
  assert.deepEqual(betProgress(m, { step: "owed", amount: 1n, refund: false }, 9_000), { done: 3, end: "owed" });
});

test("a bet on its way waits for the wallet, then for Stellar", () => {
  assert.deepEqual(sealingProgress({}, "sending"), { done: 0 });
  assert.deepEqual(sealingProgress({ approved: true }, "sending"), { done: 1 });
  assert.deepEqual(sealingProgress({ approved: false }, "failed"), { done: 0, end: "failed" });
  assert.deepEqual(sealingProgress({ approved: true }, "unsure"), { done: 1, end: "unsure" });
});
