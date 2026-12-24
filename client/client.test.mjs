import assert from "node:assert/strict";
import { test } from "node:test";
import { scValToNative } from "@stellar/stellar-sdk";
import { UNIT, chanceBelow, quote, roundStrikeBelow, seriesParams, toOraclePrice, toRate } from "./index.mjs";

const DAY = 86_400;

test("series terms are encoded with keys in byte order", () => {
  const v = seriesParams({
    currency: "BRL", strike: 5n, payout: 10n * UNIT, closeAt: 300, settleAt: 900, records: 3, minRecords: 2,
  });
  const keys = Object.keys(scValToNative(v)); // in encoded order
  assert.deepEqual(keys, [...keys].sort());
  // `payout` sorts before `pays_if`; the network rejects the struct otherwise.
  assert.ok(keys.indexOf("payout") < keys.indexOf("pays_if"));
  assert.deepEqual(scValToNative(v).pays_if, ["Above"]);
});

test("rates and oracle prices are inverses", () => {
  for (const rate of [5.652, 1450, 89.95]) {
    assert.ok(Math.abs(toRate(toOraclePrice(rate)) / rate - 1) < 1e-9);
  }
});

test("a lower strike is less likely, and today's rate is a coin flip", () => {
  const at = (strikeRate) => chanceBelow({ currency: "BRL", spotRate: 5.65, strikeRate, seconds: 7 * DAY });
  assert.ok(Math.abs(at(5.65) - 0.5) < 1e-6);
  assert.ok(at(5.5) < at(5.6) && at(5.6) < 0.5);
  // One typical move (15% a year over 7 days is about 2.08%) below: 15.87%.
  assert.ok(Math.abs(at(5.65 * Math.exp(-0.15 * Math.sqrt(7 / 365))) - 0.1587) < 1e-3);
});

test("strikes are round and below today's rate", () => {
  for (const [currency, spotRate] of [["BRL", 5.6527], ["NGN", 1452.3], ["INR", 89.95], ["PHP", 58.7]]) {
    const k = roundStrikeBelow({ currency, spotRate, seconds: 2 * DAY, sigmas: 0.5 });
    assert.ok(k < spotRate && k > spotRate * 0.95, `${currency} ${k}`);
    assert.ok(String(k).replace(".", "").length <= 5, `${currency} ${k} is not round`);
  }
});

test("quotes cover the fair chance and stay below the payout", () => {
  const payout = 10n * UNIT;
  assert.equal(quote(0.3, payout), 35_000_000n); // 3.45 rounded up to 3.5
  assert.ok(quote(0.8, payout) < payout);
  assert.equal(quote(0.81, payout), undefined);
  assert.equal(quote(0.01, payout), undefined);
});
