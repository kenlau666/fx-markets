import assert from "node:assert/strict";
import { test } from "node:test";
import { isQuick } from "@fx-markets/client";
import { coinsNeeded, currenciesTrade, marketTimes, quickAssets, quickTimes } from "./targets.mjs";

const at = (iso) => Date.parse(iso) / 1000;
const times = (iso) => marketTimes(at(iso)).map((t) => new Date(t.settleAt * 1000).toISOString().slice(0, 13));

test("a market today, one tomorrow and one on a Friday", () => {
  assert.deepEqual(times("2027-01-12T03:00:00Z"), ["2027-01-12T12", "2027-01-13T12", "2027-01-15T12"]);
  assert.deepEqual(times("2027-01-12T04:00:00Z"), ["2027-01-12T12", "2027-01-13T12", "2027-01-15T12"]);
  assert.deepEqual(times("2027-01-12T04:00:01Z"), ["2027-01-12T18", "2027-01-13T12", "2027-01-15T12"]);
});

test("weekends, Christmas and New Year's Day are skipped", () => {
  // On a Monday the first line can be taken at midnight. A line from while markets are shut is
  // Friday's price, and by Sunday evening there are other places to see that it has moved.
  assert.deepEqual(times("2026-12-24T17:00:00Z"), ["2026-12-28T06", "2026-12-28T12", "2027-01-08T12"]);
  assert.deepEqual(times("2027-01-15T17:00:00Z"), ["2027-01-18T06", "2027-01-18T12", "2027-01-22T12"]);
});

test("at any hour: distinct times on an oracle period, open for nearly two hours or more, with the line just after closing", () => {
  for (let t = at("2026-12-20T00:00:00Z"), i = 0; i < 24 * 30; i++, t += 3600) {
    const all = marketTimes(t);
    assert.equal(new Set(all.map((m) => m.settleAt)).size, all.length);
    for (const { settleAt, lineAt, closeAt } of all) {
      assert.ok(settleAt % 300 === 0 && settleAt < t + 30 * 86_400);
      assert.ok(closeAt >= t + 115 * 60);
      assert.equal(lineAt - closeAt, 300); // the least the contract takes
      assert.ok(lineAt % 300 === 0 && settleAt - lineAt >= 6 * 3600);
    }
  }
});

test("there is always a quick market with three minutes or more to bet", () => {
  const start = at("2027-01-12T03:00:00Z");
  for (let t = start; t < start + 1200; t += 7) {
    const { settleAt, lineAt, closeAt } = quickTimes(t, Infinity);
    assert.equal(settleAt % 600, 0);
    assert.deepEqual([lineAt - closeAt, settleAt - lineAt], [300, 600]);
    assert.ok(isQuick({ records: 1, settleAt, lineAt, closeAt }));
    assert.ok(closeAt - t >= 180 && closeAt - t < 780);
    assert.ok(settleAt - t < 28 * 60); // from bet to result
  }
});

/** What a quick market may be on, if it opens at this time. */
const quickOn = (/** @type {string} */ iso) => quickAssets(quickTimes(at(iso), Infinity), ["BRL"], ["BTC"])[0];

test("quick markets are on coins only while currency markets are shut", () => {
  assert.equal(quickOn("2027-01-12T12:00:00Z"), "BRL"); // a Tuesday
  assert.equal(quickOn("2027-01-16T12:00:00Z"), "BTC"); // a Saturday
  assert.equal(quickOn("2026-12-25T12:00:00Z"), "BTC");
  assert.equal(quickOn("2027-01-01T12:00:00Z"), "BTC");
  // Friday evening and Sunday evening: currencies must trade from closing to the result.
  assert.equal(quickOn("2027-01-15T20:31:00Z"), "BRL"); // settles at 20:50
  assert.equal(quickOn("2027-01-15T20:33:00Z"), "BTC"); // settles at 21:00
  assert.equal(quickOn("2027-01-17T21:51:00Z"), "BTC"); // closes at 21:55
  assert.equal(quickOn("2027-01-17T21:53:00Z"), "BRL"); // closes at 22:05
  // New Year's Eve and the night after New Year's Day, which is a Friday, so a weekend follows.
  assert.equal(quickOn("2026-12-31T23:31:00Z"), "BRL");
  assert.equal(quickOn("2026-12-31T23:33:00Z"), "BTC"); // settles at midnight
  assert.equal(quickOn("2027-01-02T00:30:00Z"), "BTC");
});

test("coins never get a longer market, and currencies none while they are shut", () => {
  for (let t = at("2026-12-20T00:00:00Z"), i = 0; i < 24 * 30; i++, t += 3600) assert.ok(marketTimes(t).every((m) => currenciesTrade(m.settleAt) && currenciesTrade(m.closeAt)));
});

test("a coin's prices are there well before the first round on it, and until the last is settled", () => {
  assert.equal(coinsNeeded(at("2027-01-12T12:00:00Z"), []), false); // a weekday needs no second oracle
  // The last coin round closes at 21:55 on a Sunday. Its line and its result come after currencies trade again.
  const sunday = { currency: "BTC", outcome: "Pending", records: 1, ...quickTimes(at("2027-01-17T21:50:00Z"), Infinity) };
  assert.equal(sunday.settleAt, at("2027-01-17T22:10:00Z"));
  const after = at("2027-01-17T22:11:00Z");
  for (const t of ["22:00", "22:05", "22:11"]) assert.equal(coinsNeeded(at(`2027-01-17T${t}:00Z`), [sunday]), true);
  const first = { currency: "BTC", outcome: "Pending", records: 1, closeAt: at("2027-01-17T21:48:00Z"), settleAt: at("2027-01-17T21:50:00Z") };
  assert.equal(coinsNeeded(after, [first]), true); // on the first contract
  assert.equal(coinsNeeded(after, [{ ...sunday, outcome: "Weaker" }]), false);
  assert.equal(coinsNeeded(after, [{ ...sunday, currency: "BRL" }]), false);
  const start = at("2026-12-20T00:00:00Z");
  for (let t = start; t < start + 30 * 86_400; t += 300) {
    if (quickAssets(quickTimes(t, Infinity), ["BRL"], ["BTC"])[0] === "BRL") continue;
    // The keeper looks at 19 prices, five minutes apart, to choose one.
    for (let back = 0; back <= 19; back++) assert.ok(coinsNeeded(t - back * 300, []), new Date(t * 1000).toISOString());
  }
});

test("a stranger's market on a coin doesn't bring coins in on a weekday", () => {
  const theirs = (/** @type {string} */ settles, days = 0) => [{
    currency: "BTC", outcome: "Pending", records: 1, closeAt: at(settles) - 900 - days * 86_400, lineAt: at(settles) - 600, settleAt: at(settles),
  }];
  assert.equal(coinsNeeded(at("2027-01-12T12:00:00Z"), theirs("2027-01-12T11:50:00Z")), false);
  assert.equal(coinsNeeded(at("2027-01-12T12:00:00Z"), theirs("2027-01-16T12:00:00Z")), false);
  assert.equal(coinsNeeded(at("2027-01-12T12:00:00Z"), theirs("2027-01-12T11:50:00Z", 2)), false); // closed on a Sunday
});

test("no quick market that the keeper couldn't finish", () => {
  const t = at("2027-01-12T03:00:00Z");
  const { settleAt } = quickTimes(t, Infinity);
  assert.ok(quickTimes(t, settleAt + 210));
  assert.equal(quickTimes(t, settleAt + 209), undefined);
  assert.equal(quickTimes(t, 0), undefined); // a single pass
});
