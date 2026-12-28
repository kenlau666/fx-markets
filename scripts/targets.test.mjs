import assert from "node:assert/strict";
import { test } from "node:test";
import { marketTimes, quickTimes } from "./targets.mjs";

const at = (iso) => Date.parse(iso) / 1000;
const times = (iso) => marketTimes(at(iso)).map((t) => new Date(t.settleAt * 1000).toISOString().slice(0, 13));

test("a market today, one tomorrow and one on a Friday", () => {
  assert.deepEqual(times("2027-01-12T03:00:00Z"), ["2027-01-12T12", "2027-01-13T12", "2027-01-15T12"]);
  assert.deepEqual(times("2027-01-12T04:00:00Z"), ["2027-01-12T12", "2027-01-13T12", "2027-01-15T12"]);
  assert.deepEqual(times("2027-01-12T04:00:01Z"), ["2027-01-12T18", "2027-01-13T12", "2027-01-15T12"]);
});

test("weekends, Christmas and New Year's Day are skipped", () => {
  assert.deepEqual(times("2026-12-24T17:00:00Z"), ["2026-12-28T00", "2026-12-28T12", "2027-01-08T12"]);
  assert.deepEqual(times("2027-01-15T17:00:00Z"), ["2027-01-18T00", "2027-01-18T12", "2027-01-22T12"]);
});

test("at any hour: distinct times on an oracle period, open for two hours or more, closing well ahead", () => {
  for (let t = at("2026-12-20T00:00:00Z"), i = 0; i < 24 * 30; i++, t += 3600) {
    const all = marketTimes(t);
    assert.equal(new Set(all.map((m) => m.settleAt)).size, all.length);
    for (const { settleAt, closeAt } of all) {
      assert.ok(settleAt % 300 === 0 && settleAt < t + 30 * 86_400);
      assert.ok(closeAt >= t + 2 * 3600);
      assert.ok(settleAt - closeAt >= 6 * 3600);
    }
  }
});

test("there is always a quick market with three minutes or more to bet", () => {
  const start = at("2027-01-12T03:00:00Z");
  for (let t = start; t < start + 1200; t += 7) {
    const { settleAt, closeAt } = quickTimes(t, Infinity);
    assert.equal(settleAt % 600, 0);
    assert.equal(settleAt - closeAt, 120); // the contract needs it to close before the first averaged price
    assert.ok(closeAt - t >= 180 && closeAt - t < 780);
    // From bet to payout: the rest of the betting time, two minutes, and the settlement delay.
    assert.ok(settleAt + 600 - t <= 25 * 60);
  }
});

test("no quick market over a weekend, or one the keeper couldn't finish", () => {
  assert.equal(quickTimes(at("2027-01-16T12:00:00Z"), Infinity), undefined);
  const t = at("2027-01-12T03:00:00Z");
  const { settleAt } = quickTimes(t, Infinity);
  assert.ok(quickTimes(t, settleAt + 720));
  assert.equal(quickTimes(t, settleAt + 719), undefined);
  assert.equal(quickTimes(t, 0), undefined); // a single pass
});
