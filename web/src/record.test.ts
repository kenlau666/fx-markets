import assert from "node:assert/strict";
import { test } from "node:test";
import { type Bet, type Market, OPEN_WINDOW, type Side } from "@fx-markets/client";
import { trackRecord } from "./record.ts";

const NOW = 1_800_000_000;
const usd = (n: number) => BigInt(Math.round(n * 1e7));
const market = (id: number, more: Partial<Market> = {}): Market => ({
  id, currency: "BRL", strike: 1n, closeAt: NOW - 7200, settleAt: NOW - 3600 + id, records: 6, minRecords: 6,
  outcome: "Pending", pool: usd(60), bets: 3, opened: 0, stronger: 0n, weaker: 0n, settlePrice: 0n, recordsUsed: 0, settledAt: 0,
  ...more,
});
/** Settled above the line, with every pick open: $20 above, $40 below. */
const above = (id: number, more: Partial<Market> = {}) =>
  market(id, { outcome: "Weaker", opened: 3, weaker: usd(20), stronger: usd(40), settlePrice: 1n, settledAt: NOW - 3000, ...more });
let bets = 0;
const bet = (marketId: number, dollars: number, pick?: Side, paid = false): Bet =>
  ({ marketId, id: bets++, user: "G", stake: usd(dollars), commitment: "", sealed: new Uint8Array(), pick, paid });
const record = (mine: Bet[], markets: Market[], strangers: number[] = [], now = NOW) =>
  trackRecord(mine, new Map(markets.map((m) => [m.id, m])), (id) => !strangers.includes(id), now, 200);
const score = (r: ReturnType<typeof record>) => [r.won, r.lost, r.refunded, r.undecided];

test("a win and a loss, with the fee taken from the winnings only", () => {
  const r = record([bet(1, 10, "Weaker", true), bet(2, 10, "Stronger")], [above(1), above(2)]);
  assert.deepEqual(score(r), [1, 1, 0, 0]);
  // Half of the $20 above gets half of the $40 below, less 2%: +$19.60. Then -$10.
  assert.equal(r.profit, usd(9.6));
  assert.equal(r.staked, usd(20));
  assert.deepEqual(r.rounds.map((x) => [x.market.id, x.result, x.profit]), [[2, "lost", usd(-10)], [1, "won", usd(19.6)]]);
});

test("a win counts whether or not it has been collected", () => {
  const paid = record([bet(1, 10, "Weaker", true)], [above(1)]);
  const unpaid = record([bet(1, 10, "Weaker", false)], [above(1)]);
  assert.deepEqual([score(unpaid), unpaid.profit], [score(paid), paid.profit]);
});

test("a sealed pick shows as sealed, and says nothing about which way it went", () => {
  const r = record([bet(1, 10)], [market(1, { closeAt: NOW + 600, settleAt: NOW + 1200 })]);
  assert.deepEqual(score(r), [0, 0, 0, 1]);
  assert.deepEqual([r.profit, r.staked], [0n, 0n]);
  const [round] = r.rounds;
  assert.deepEqual([round.above, round.below, round.unopened, round.stake], [0n, 0n, usd(10), usd(10)]);
});

test("an open pick on a market that hasn't settled is undecided", () => {
  const r = record([bet(1, 10, "Weaker")], [market(1, { opened: 3 })]);
  assert.deepEqual(score(r), [0, 0, 0, 1]);
  assert.equal(r.rounds[0].above, usd(10));
});

test("nothing is decided while someone's seal is still shut, until its day is over", () => {
  const m = above(1, { opened: 2 });
  const mine = [bet(1, 10, "Weaker")];
  assert.deepEqual(score(record(mine, [m])), [0, 0, 0, 1]);
  assert.deepEqual(score(record(mine, [m], [], m.settledAt + OPEN_WINDOW)), [1, 0, 0, 0]);
});

test("a seal that never opens is a loss", () => {
  const m = above(1, { opened: 2 });
  const r = record([bet(1, 5)], [m], [], m.settledAt + OPEN_WINDOW);
  assert.deepEqual(score(r), [0, 1, 0, 0]);
  assert.equal(r.profit, usd(-5));
  assert.equal(r.rounds[0].unopened, usd(5));
});

test("refunds are neither wins nor losses, and their stakes don't count", () => {
  const tie = above(1, { outcome: "Void" });
  const noPrice = market(2, { outcome: "Void", settledAt: NOW - 100 });
  const nobodyRight = above(3, { weaker: 0n, stronger: usd(60) });
  const r = record([bet(1, 10, "Weaker"), bet(2, 10), bet(3, 10, "Stronger", true)], [tie, noPrice, nobodyRight]);
  assert.deepEqual(score(r), [0, 0, 3, 0]);
  assert.deepEqual([r.profit, r.staked], [0n, 0n]);
});

test("several bets on one market are one result", () => {
  const split = record([bet(1, 5, "Weaker"), bet(1, 5, "Weaker")], [above(1)]);
  assert.deepEqual(score(split), [1, 0, 0, 0]);
  assert.equal(split.profit, usd(19.6));
  // Backing both sides: $5 above returns $14.80, and $15 below is lost.
  const both = record([bet(1, 5, "Weaker"), bet(1, 15, "Stronger")], [above(1)]);
  assert.deepEqual(score(both), [0, 1, 0, 0]);
  assert.equal(both.profit, usd(-5.2));
  assert.deepEqual([both.rounds[0].above, both.rounds[0].below], [usd(5), usd(15)]);
});

test("being right when nobody was wrong is a win of nothing", () => {
  const r = record([bet(1, 10, "Weaker")], [above(1, { weaker: usd(60), stronger: 0n })]);
  assert.deepEqual(score(r), [1, 0, 0, 0]);
  assert.equal(r.profit, 0n);
});

test("bets on markets that strangers opened don't count, but are owned up to", () => {
  const r = record([bet(1, 10, "Weaker"), bet(2, 10, "Weaker"), bet(9, 10)], [above(1), above(2)], [2]);
  assert.deepEqual(score(r), [1, 0, 0, 0]);
  assert.equal(r.elsewhere, 1);
  assert.deepEqual(score(record([], [])), [0, 0, 0, 0]);
});
