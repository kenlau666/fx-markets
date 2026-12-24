import assert from "node:assert/strict";
import { test } from "node:test";
import { stockTargets } from "./targets.mjs";

const at = (iso) => Date.parse(iso) / 1000;
const times = (iso) => stockTargets(at(iso)).map((t) => new Date(t.settleAt * 1000).toISOString().slice(0, 16));

test("one series settles in 1-2 days, one on a Friday 3-10 days away", () => {
  assert.deepEqual(times("2026-12-24T03:00:00Z"), ["2026-12-25T12:00", "2027-01-01T12:00"]);
  assert.deepEqual(times("2026-12-24T12:00:00Z"), ["2026-12-25T12:00", "2027-01-01T12:00"]);
  assert.deepEqual(times("2026-12-24T12:00:01Z"), ["2026-12-26T12:00", "2027-01-01T12:00"]);
  assert.deepEqual(times("2026-12-29T12:00:00Z"), ["2026-12-30T12:00", "2027-01-01T12:00"]);
});

test("the two never collide, and are always on an oracle period", () => {
  for (let t = at("2027-01-01T00:00:00Z"), i = 0; i < 24 * 14; i++, t += 3600) {
    const [soon, week] = stockTargets(t);
    assert.ok(soon.settleAt - t >= 86_400 && soon.settleAt - t < 2 * 86_400);
    assert.ok(week.settleAt - t >= 3 * 86_400 && week.settleAt - t < 10 * 86_400);
    assert.equal(soon.settleAt % 300, 0);
  }
});
