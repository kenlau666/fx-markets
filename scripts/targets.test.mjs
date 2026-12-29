import assert from "node:assert/strict";
import { test } from "node:test";
import { coinsNeeded, currenciesTrade, marketTimes, quickAssets, quickTimes } from "./targets.mjs";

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

/** What a quick market may be on, if it opens at this time. */
const quickOn = (/** @type {string} */ iso) => quickAssets(quickTimes(at(iso), Infinity).settleAt, ["BRL"], ["BTC"])[0];

test("quick markets are on coins only while currency markets are shut", () => {
  assert.equal(quickOn("2027-01-12T12:00:00Z"), "BRL"); // a Tuesday
  assert.equal(quickOn("2027-01-16T12:00:00Z"), "BTC"); // a Saturday
  assert.equal(quickOn("2026-12-25T12:00:00Z"), "BTC");
  assert.equal(quickOn("2027-01-01T12:00:00Z"), "BTC");
  // Friday evening and Sunday evening: it is the settlement time that counts.
  assert.equal(quickOn("2027-01-15T20:44:00Z"), "BRL"); // settles at 20:50
  assert.equal(quickOn("2027-01-15T20:46:00Z"), "BTC"); // settles at 21:00
  assert.equal(quickOn("2027-01-17T21:44:00Z"), "BTC"); // settles at 21:50
  assert.equal(quickOn("2027-01-17T21:46:00Z"), "BRL"); // settles at 22:00
  // New Year's Eve and the night after New Year's Day, which is a Friday, so a weekend follows.
  assert.equal(quickOn("2026-12-31T23:44:00Z"), "BRL");
  assert.equal(quickOn("2026-12-31T23:46:00Z"), "BTC");
  assert.equal(quickOn("2027-01-02T00:30:00Z"), "BTC");
});

test("coins never get a longer market, and currencies none while they are shut", () => {
  for (let t = at("2026-12-20T00:00:00Z"), i = 0; i < 24 * 30; i++, t += 3600) assert.ok(marketTimes(t).every((m) => currenciesTrade(m.settleAt)));
});

test("a coin's prices are there well before the first round on it, and until the last is settled", () => {
  assert.equal(coinsNeeded(at("2027-01-12T12:00:00Z"), []), false); // a weekday needs no second oracle
  const sunday = { currency: "BTC", outcome: "Pending", settleAt: at("2027-01-17T21:50:00Z") };
  const after = at("2027-01-17T22:01:00Z");
  assert.equal(coinsNeeded(after, [sunday]), true);
  assert.equal(coinsNeeded(after, [{ ...sunday, outcome: "Weaker" }]), false);
  assert.equal(coinsNeeded(after, [{ ...sunday, currency: "BRL" }]), false);
  const start = at("2026-12-20T00:00:00Z");
  for (let t = start; t < start + 30 * 86_400; t += 300) {
    const { settleAt } = quickTimes(t, Infinity);
    if (currenciesTrade(settleAt)) continue;
    // The keeper looks at 19 prices, five minutes apart, to choose one.
    for (let back = 0; back <= 19; back++) assert.ok(coinsNeeded(t - back * 300, []), new Date(t * 1000).toISOString());
  }
});

test("a stranger's market on a coin doesn't bring coins in on a weekday", () => {
  const theirs = (/** @type {string} */ settles) => [{ currency: "BTC", outcome: "Pending", settleAt: at(settles) }];
  assert.equal(coinsNeeded(at("2027-01-12T12:00:00Z"), theirs("2027-01-12T11:50:00Z")), false);
  assert.equal(coinsNeeded(at("2027-01-12T12:00:00Z"), theirs("2027-01-16T12:00:00Z")), false);
});

test("no quick market that the keeper couldn't finish", () => {
  const t = at("2027-01-12T03:00:00Z");
  const { settleAt } = quickTimes(t, Infinity);
  assert.ok(quickTimes(t, settleAt + 720));
  assert.equal(quickTimes(t, settleAt + 719), undefined);
  assert.equal(quickTimes(t, 0), undefined); // a single pass
});
