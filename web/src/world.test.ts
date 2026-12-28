import assert from "node:assert/strict";
import { test } from "node:test";
import { type Market, SETTLE_DELAY, UNIT, toOraclePrice } from "@fx-markets/client";
import { quickTimes } from "../../scripts/targets.mjs";
import { gap, rate } from "./format.ts";
import { type World, canSettle, crowdOf, isBusy, keeperOnTime, openMarkets, quickMarket, strangersMarkets, whyNoQuickMarket } from "./world.ts";

const NOW = 1_800_000_000;
const market = (more: Partial<Market>): Market => ({
  id: 1, currency: "BRL", strike: toOraclePrice(5.65), closeAt: NOW + 3600, settleAt: NOW + 7200, records: 6, minRecords: 6,
  outcome: "Pending", pool: 0n, bets: 2, opened: 0, stronger: 0n, weaker: 0n, settlePrice: 0n, recordsUsed: 0, settledAt: 0,
  ...more,
});
const quick = (closesIn: number, more: Partial<Market> = {}) =>
  market({ id: 9, closeAt: NOW + closesIn, settleAt: NOW + closesIn + 120, records: 1, minRecords: 1, ...more });
const world = (markets: Market[], house: number[], more: Partial<World> = {}): World => ({
  spots: { BRL: { rate: 5.65, at: NOW } }, copiedAt: NOW - 300, loadedAt: NOW, mine: [], ready: new Set(),
  markets: new Map(markets.map((m) => [m.id, m])), house: new Set(house), ...more,
});
const ids = (markets: Market[]) => markets.map((m) => m.id);

test("a stranger's market never comes before ours, however soon it settles", () => {
  const w = world([market({ id: 1 }), market({ id: 2, settleAt: NOW + 300 }), market({ id: 3, settleAt: NOW + 5000 })], [1, 3]);
  assert.deepEqual(ids(openMarkets(w, NOW)), [3, 1]);
  assert.deepEqual(ids(strangersMarkets(w, NOW)), [2]);
  const absurd = world([market({ strike: toOraclePrice(9) }), market({ id: 2, bets: 0 })], []);
  assert.deepEqual(ids(strangersMarkets(absurd, NOW)), []);
});

test("the quick market on offer is ours, open, and leaves time to bet", () => {
  const on = (w: World) => quickMarket(w, NOW)?.id;
  assert.equal(on(world([quick(300), quick(900, { id: 10 })], [9, 10])), 9);
  assert.equal(on(world([quick(44), quick(644, { id: 10 })], [9, 10])), 10);
  assert.equal(on(world([quick(300)], [])), undefined); // a stranger's
  assert.equal(on(world([market({})], [1])), undefined);
});

test("no quick market is offered while the keeper is behind", () => {
  const late = quick(-1200, { id: 8 }); // due to settle 480 seconds ago
  assert.equal(keeperOnTime(world([], [])), true);
  assert.equal(keeperOnTime(world([], [], { copiedAt: NOW - 901 })), false);
  assert.equal(keeperOnTime(world([late], [8])), false);
  assert.equal(keeperOnTime(world([late], [])), true); // not the keeper's to answer for
  assert.equal(quickMarket(world([late, quick(300)], [8, 9]), NOW), undefined);
  const priceless = quick(-3600, { id: 8 }); // one missing price holds a market up for hours, but not the next
  assert.equal(quickMarket(world([priceless, quick(300)], [8, 9]), NOW)?.id, 9);
});

test("a market that fell due since the app last looked isn't missing its price", () => {
  const m = market({ settleAt: NOW - SETTLE_DELAY });
  assert.equal(canSettle(world([m], [1], { loadedAt: NOW - 5 }), m), "unknown");
  assert.equal(canSettle(world([m], [1], { loadedAt: NOW + 29 }), m), "unknown"); // Stellar's clock may be behind
  assert.equal(canSettle(world([m], [1], { loadedAt: NOW + 30 }), m), "no");
  assert.equal(canSettle(world([m], [1], { ready: new Set([1]) }), m), "yes");
});

test("the app says why there is no quick market, and only what it can tell", () => {
  const at = (iso: string) => Date.parse(iso) / 1000;
  const fresh = (t: number) => world([], [], { copiedAt: t - 300, loadedAt: t });
  const why = (iso: string, w = fresh(at(iso))) => whyNoQuickMarket(w, at(iso));
  assert.deepEqual(why("2026-12-28T12:20:00Z"), { why: "unknown" });
  assert.deepEqual(why("2026-12-28T12:20:00Z", world([], [], { copiedAt: 0 })), { why: "late" });
  // Shut is the reason that matters, even if the keeper is late too.
  assert.deepEqual(why("2027-01-16T12:00:00Z", world([], [], { copiedAt: 0 })), { why: "shut", until: at("2027-01-17T22:00:00Z") });
  assert.deepEqual(why("2026-12-31T23:50:00Z"), { why: "shut", until: at("2027-01-03T22:00:00Z") }); // New Year, then a weekend
});

test("the app and the keeper agree on when there are quick markets", () => {
  const start = Date.parse("2026-12-20T00:00:00Z") / 1000;
  for (let t = start; t < start + 30 * 86_400; t += 1150) {
    const w = world([], [], { copiedAt: t, loadedAt: t });
    assert.equal(whyNoQuickMarket(w, t).why === "shut", quickTimes(t, Infinity) === undefined, new Date(t * 1000).toISOString());
  }
});

test("the app refreshes faster when something is about to happen", () => {
  assert.equal(isBusy(world([market({})], [1]), NOW), false);
  assert.equal(isBusy(world([quick(60)], [9]), NOW), true);
  assert.equal(isBusy(world([quick(-60)], [9]), NOW), true);
  assert.equal(isBusy(world([quick(-730)], [9]), NOW), true); // due to settle
  assert.equal(isBusy(world([quick(60)], []), NOW), false);
});

test("the crowd leaves out the house, and waits for every pick", () => {
  const bet = (user: string, dollars: number, side?: "Weaker" | "Stronger") => ({ user, stake: BigInt(dollars) * UNIT, side });
  const house = [bet("H", 25, "Weaker"), bet("H", 25, "Stronger")];
  assert.equal(crowdOf(house, "H"), null);
  assert.equal(crowdOf([...house, bet("A", 10, "Weaker")], "H"), null); // one bettor is no crowd
  assert.equal(crowdOf([...house, bet("A", 10), bet("B", 3, "Weaker")], "H"), null);
  assert.deepEqual(
    crowdOf([...house, bet("A", 10, "Weaker"), bet("A", 5, "Weaker"), bet("B", 3, "Stronger")], "H"),
    { people: 2, above: 15n * UNIT, below: 3n * UNIT },
  );
});

test("a price that ended beside the line doesn't read as a tie", () => {
  assert.equal(rate(19.8901, 19.89), "19.8901");
  assert.equal(rate(19.89, 19.89), "19.89");
  assert.equal(rate(19.95, 19.89), "19.95");
  assert.equal(gap(19.8901, 19.89), "0.0001");
});
