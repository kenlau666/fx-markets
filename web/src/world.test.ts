import assert from "node:assert/strict";
import { test } from "node:test";
import { type Market, PRICE_LAG, SETTLE_DELAY, UNIT, toOraclePrice } from "@fx-markets/client";
import { gap, rate } from "./format.ts";
import { type World, canSettle, closedMarkets, crowdOf, isBusy, keeperOnTime, openMarkets, quickMarket, strangersMarkets } from "./world.ts";

const NOW = 1_800_000_000;
const market = (more: Partial<Market>): Market => ({
  id: 1, currency: "BRL", strike: toOraclePrice(5.65, "BRL"), closeAt: NOW + 3600, settleAt: NOW + 7200, records: 6, minRecords: 6,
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
  const absurd = world([market({ strike: toOraclePrice(9, "BRL") }), market({ id: 2, bets: 0 })], []);
  assert.deepEqual(ids(strangersMarkets(absurd, NOW)), []);
});

test("markets on the replaced contract are no longer offered, but their results still show", () => {
  const later = { strike: 0n, lineAt: NOW + 3900 };
  const w = world([market({ id: 1 }), market({ id: 2 }), quick(300, { id: 3 }), quick(-300, { id: 4 }), market({ id: 1000, ...later })], [1, 3, 4, 1000], { firstMarket: 1000 });
  assert.deepEqual(ids(openMarkets(w, NOW)), [1000]);
  assert.deepEqual(ids(strangersMarkets(w, NOW)), []);
  assert.equal(quickMarket(w, NOW), undefined);
  assert.deepEqual(ids(closedMarkets(w, NOW)), [4]);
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

test("the app refreshes faster when something is about to happen", () => {
  assert.equal(isBusy(world([market({})], [1]), NOW), false);
  assert.equal(isBusy(world([quick(60)], [9]), NOW), true);
  assert.equal(isBusy(world([quick(-60)], [9]), NOW), true);
  assert.equal(isBusy(world([quick(-730)], [9]), NOW), true); // due to settle
  assert.equal(isBusy(world([quick(60)], []), NOW), false);
});

test("a market whose line comes later is refreshed for its start, and falls due sooner", () => {
  const m = market({ strike: 0n, closeAt: NOW - 400, lineAt: NOW - 100, settleAt: NOW + 500, records: 1 });
  assert.equal(isBusy(world([m], [1]), NOW), true); // its starting price is on the way
  assert.equal(isBusy(world([{ ...m, strike: 1n }], [1]), NOW), false);
  assert.equal(isBusy(world([{ ...m, strike: 1n }], [1]), NOW + 510), true);
  const due = { ...m, settleAt: NOW - PRICE_LAG };
  assert.equal(canSettle(world([due], [1], { loadedAt: NOW + 29 }), due), "unknown");
  assert.equal(canSettle(world([due], [1], { loadedAt: NOW + 30 }), due), "no");
  // Nothing about a stranger's market without a line can be absurd yet.
  assert.deepEqual(ids(strangersMarkets(world([market({ strike: 0n, lineAt: NOW + 3900 })], []), NOW)), [1]);
});

test("the crowd leaves out the house, and waits for every pick", () => {
  const bet = (user: string, dollars: number, side?: "Weaker" | "Stronger") => ({ user, stake: BigInt(dollars) * UNIT, side });
  const house = [bet("H", 25, "Weaker"), bet("H", 25, "Stronger")];
  assert.equal(crowdOf(house, "BRL", "H"), null);
  assert.equal(crowdOf([...house, bet("A", 10, "Weaker")], "BRL", "H"), null); // one bettor is no crowd
  assert.equal(crowdOf([...house, bet("A", 10), bet("B", 3, "Weaker")], "BRL", "H"), null);
  assert.deepEqual(
    crowdOf([...house, bet("A", 10, "Weaker"), bet("A", 5, "Weaker"), bet("B", 3, "Stronger")], "BRL", "H"),
    { people: 2, above: 15n * UNIT, below: 3n * UNIT },
  );
  // A stronger bitcoin ends above the line, where a stronger real ends below it.
  assert.deepEqual(crowdOf([bet("A", 10, "Stronger"), bet("B", 3, "Weaker")], "BTC", "H"), { people: 2, above: 10n * UNIT, below: 3n * UNIT });
});

test("a price that ended beside the line doesn't read as a tie", () => {
  assert.equal(rate(19.8901, 19.89), "19.8901");
  assert.equal(rate(19.89, 19.89), "19.89");
  assert.equal(rate(19.95, 19.89), "19.95");
  assert.equal(gap(19.8901, 19.89), "0.0001");
});
