import assert from "node:assert/strict";
import { test } from "node:test";
import type { Market } from "@fx-markets/client";
import { winInWords } from "./win-text.ts";

const usd = (n: number) => BigInt(Math.round(n * 1e7));
/** Settled above the line: $20 above, $40 below. */
const m: Market = {
  id: 7, currency: "BRL", strike: 17_699_115_044_248n, closeAt: 0, settleAt: 0, records: 1, minRecords: 1, outcome: "Weaker", pool: usd(60),
  bets: 3, opened: 3, stronger: usd(40), weaker: usd(20), settlePrice: 1n, recordsUsed: 1, settledAt: 0,
};

test("a win is put in words, less the fee", () => {
  assert.match(winInWords(m, { stake: usd(10), pick: "Weaker" }, 200)!, /^I called USD\/BRL above 5\.65 on fx-markets and won \$19\.60 in test money\./);
});

test("a coin that got stronger is above the line", () => {
  const coin: Market = { ...m, currency: "BTC", strike: 4_860_000_000_000_000_000n, outcome: "Stronger" };
  assert.match(winInWords(coin, { stake: usd(20), pick: "Stronger" }, 200)!, /^I called BTC\/USD above 48,600 on fx-markets/);
});

test("nothing is said of a pick that is sealed, lost, refunded or undecided", () => {
  assert.equal(winInWords(m, { stake: usd(10) }, 200), null);
  assert.equal(winInWords(m, { stake: usd(10), pick: "Stronger" }, 200), null);
  assert.equal(winInWords({ ...m, outcome: "Void" }, { stake: usd(10), pick: "Weaker" }, 200), null);
  assert.equal(winInWords({ ...m, outcome: "Pending" }, { stake: usd(10), pick: "Weaker" }, 200), null);
  assert.equal(winInWords({ ...m, pool: usd(20), stronger: 0n }, { stake: usd(10), pick: "Weaker" }, 200), null);
});
