import assert from "node:assert/strict";
import { test } from "node:test";
import { type Market, toOraclePrice } from "@fx-markets/client";
import { bothSides, endedOf, inAll, labelOf, lineOf, netOf, placeFrom, question, whenOf } from "./words.ts";

const usd = (n: number) => BigInt(Math.round(n * 1e7));
const T = Date.UTC(2026, 11, 30, 10) / 1000;
/** Betting closed at 10:00, it starts at 10:05 and ends at 10:15. */
const round: Market = {
  id: 1000, currency: "BRL", strike: 0n, closeAt: T, lineAt: T + 300, settleAt: T + 900, records: 1, minRecords: 1, outcome: "Pending",
  pool: usd(60), bets: 3, opened: 3, stronger: usd(40), weaker: usd(20), settlePrice: 0n, recordsUsed: 0, settledAt: 0,
};
const started: Market = { ...round, strike: toOraclePrice(5.65, "BRL") };
const { lineAt: _, ...old } = started;

test("until it has started, a round has no line, and says up or down", () => {
  assert.equal(lineOf(round), null);
  assert.equal(question(round), "USD/BRL up or down?");
  assert.equal(question(started), "USD/BRL up or down?");
  assert.equal(whenOf(round), "Wed 30 Dec, 10:05 to 10:15 UTC");
  assert.equal(whenOf({ ...round, settleAt: T + 300 + 86_400 }), "Wed 30 Dec, 10:05 to Thu 31 Dec, 10:05 UTC");
  assert.equal(endedOf(round), null);
  assert.deepEqual([placeFrom(round, 5.7), placeFrom(started, 5.7), placeFrom(started, 5.6), placeFrom(started, lineOf(started)!)], [null, "above", "below", null]);
});

test("a market with a line from the start still says above or below it", () => {
  for (const m of [old, { ...started, lineAt: null }] as Market[]) {
    assert.equal(question(m), "USD/BRL above or below 5.65?");
    assert.equal(bothSides(m), "Above or below");
    assert.equal(whenOf(m), "Wed 30 Dec, 10:15 UTC");
    assert.equal(endedOf({ ...m, outcome: "Weaker", settlePrice: toOraclePrice(5.66, "BRL") }), "It ended above, at 5.66");
  }
});

test("how it ended: up, down, where it started, or without a price", () => {
  const end = (outcome: Market["outcome"], rate: number, m = started) => endedOf({ ...m, outcome, settlePrice: rate ? toOraclePrice(rate, m.currency) : 0n });
  assert.equal(end("Weaker", 5.66), "It went up, from 5.65 to 5.66");
  assert.equal(end("Stronger", 5.6499), "It went down, from 5.65 to 5.6499");
  assert.equal(end("Void", 5.65), "It ended where it started, at 5.65");
  assert.equal(end("Void", 0), null);
  assert.equal(end("Void", 0, round), null); // no starting price either
  // A coin that is worth more goes up.
  const coin: Market = { ...started, currency: "BTC", strike: toOraclePrice(48_600, "BTC") };
  assert.equal(end("Stronger", 48_650, coin), "It went up, from 48,600 to 48,650");
  assert.equal(labelOf(coin, "above"), "Up");
});

test("betting on both sides comes to one sum", () => {
  // $20 up, $40 down, and it went up. $5 up returns $14.80, and $15 down is gone.
  const m: Market = { ...started, outcome: "Weaker", settlePrice: toOraclePrice(5.66, "BRL") };
  const [up, down] = [{ stake: usd(5), pick: "Weaker" }, { stake: usd(15), pick: "Stronger" }] as const;
  assert.equal(netOf(m, [up, down], 200), usd(-5.2));
  assert.equal(inAll(m, [up, down], 200), "You bet on both sides here: −$5.20 in all.");
  assert.equal(inAll(m, [up, up], 200), null);
  assert.equal(netOf(m, [up, { stake: usd(15) }], 200), null); // a seal that never opened: not known yet
  assert.equal(netOf({ ...m, outcome: "Pending" }, [up], 200), null);
  assert.equal(netOf({ ...m, outcome: "Void" }, [up, { stake: usd(15) }], 200), 0n);
});
