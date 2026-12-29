import assert from "node:assert/strict";
import { test } from "node:test";
import { scValToNative } from "@stellar/stellar-sdk";
import {
  OPEN_WINDOW, PRICE_LAG, SETTLE_DELAY, UNIT, claimsOpen, commitmentHash, dueAt, isQuick, marketParams, marketsOf, openSeal, oracleFor, pairOf, payoutOf, placeOf, pricesIn, rateDecimals, roundRate, sealPick,
  drandKey, sealRound, settlesFrom, sideAt, toOraclePrice, toRate,
} from "./index.mjs";

const bet = {
  contract: "CAHAQWNV6FOY6HPNZODX6246HVUNOWJEMBDTMCMCNRAIHZX2PXULPCRR",
  marketId: 42,
  user: "GC5LVFOFHWHFP6WB3TQP6BT5ZSCEHISW7CTPJOW23254L2MJ2NWYFBY4",
};
const hex = (b) => Buffer.from(b).toString("hex");

test("the commitment matches the contract's (same vector as its Rust test)", () => {
  assert.equal(
    hex(commitmentHash(bet, "Stronger", new Uint8Array(32).fill(0xab))),
    "2d19add4c6c4d4d38ec6f110099d00ddd43c3951933d901d290f80bd6d400fb6",
  );
});

test("a sealed pick can't be read early", async () => {
  const { sealed } = await sealPick(bet, "Weaker", Date.now() / 1000 + 3600);
  assert.ok(sealed.length <= 1024, `${sealed.length} bytes is over the contract's limit`);
  await assert.rejects(openSeal(sealed), /too early/);
});

test("drand has no key for a future round, and one for a past round", async () => {
  const now = Date.now() / 1000;
  assert.equal(await drandKey(await sealRound(now + 60)), undefined);
  assert.match(await drandKey(await sealRound(now - 120)), /^[0-9a-f]{96}$/);
});

test("after its time, anyone can open it and it matches the commitment", async () => {
  for (const side of /** @type {const} */ (["Stronger", "Weaker"])) {
    const { sealed, commitment } = await sealPick(bet, side, Date.now() / 1000 - 120);
    const pick = await openSeal(sealed);
    assert.equal(pick.side, side);
    assert.equal(hex(commitmentHash(bet, pick.side, pick.salt)), hex(commitment));
  }
});

test("both sides seal to the same length", async () => {
  const at = Date.now() / 1000 + 3600;
  const [a, b] = await Promise.all([sealPick(bet, "Stronger", at), sealPick(bet, "Weaker", at)]);
  assert.equal(a.sealed.length, b.sealed.length);
});

test("market terms are encoded with keys in byte order", () => {
  const v = marketParams({ currency: "BRL", strike: 5n, closeAt: 300, settleAt: 900, records: 3, minRecords: 2 });
  const keys = Object.keys(scValToNative(v)); // in encoded order
  assert.deepEqual(keys, [...keys].sort());
});

test("a time for the line is only sent to a contract that knows about it", () => {
  const terms = { currency: "BRL", strike: 0n, closeAt: 250, settleAt: 900, records: 1, minRecords: 1 };
  const sent = (more) => scValToNative(marketParams({ ...terms, ...more }));
  assert.equal("line_at" in sent({}), false); // the live contract would refuse the field
  assert.equal(sent({ lineAt: 300 }).line_at, 300n);
  assert.equal(sent({ lineAt: null, strike: 5n }).line_at, null);
  const keys = Object.keys(sent({ lineAt: 300 }));
  assert.deepEqual(keys, [...keys].sort());
});

test("payouts match the contract's test cases", () => {
  const m = { outcome: "Stronger", pool: 60n * UNIT, stronger: 40n * UNIT, weaker: 20n * UNIT };
  const pays = (market, stake, pick) => Number(payoutOf(market, { stake: stake * UNIT, pick }, 200)) / 1e7;
  assert.equal(pays(m, 10n, "Stronger"), 14.9);
  assert.equal(pays(m, 30n, "Stronger"), 44.7);
  assert.equal(pays(m, 20n, "Weaker"), 0);
  assert.equal(pays(m, 20n, undefined), 0);
  assert.equal(pays({ ...m, outcome: "Weaker" }, 20n, "Weaker"), 59.2);
  assert.equal(pays({ ...m, outcome: "Void" }, 20n, undefined), 20);
  assert.equal(pays({ ...m, stronger: 0n }, 20n, "Weaker"), 20); // nobody won
});

test("claims start when every pick is open, or the window is over", () => {
  const m = { outcome: "Stronger", bets: 3, opened: 2, settledAt: 1000 };
  assert.equal(claimsOpen(m, 1000 + OPEN_WINDOW - 1), false);
  assert.equal(claimsOpen(m, 1000 + OPEN_WINDOW), true);
  assert.equal(claimsOpen({ ...m, opened: 3 }, 1000), true);
  assert.equal(claimsOpen({ ...m, outcome: "Void" }, 1000), true);
  assert.equal(claimsOpen({ ...m, outcome: "Pending", opened: 3 }, 1000 + OPEN_WINDOW), false);
});

test("rates and oracle prices are inverses, and strikes are round", () => {
  for (const [rate, code] of /** @type {[number, string][]} */ ([[5.652, "BRL"], [1450, "NGN"], [89.95, "INR"], [48_676.4, "BTC"], [0.11084, "XLM"]])) {
    assert.ok(Math.abs(toRate(toOraclePrice(rate, code), code) / rate - 1) < 1e-9);
  }
  assert.equal(toOraclePrice(48_676.4, "BTC"), 4_867_640_000_000_000_000n);
  assert.deepEqual([5.6527, 1452.3, 89.97, 58.71, 17.982].map(roundRate), [5.655, 1450, 89.95, 58.7, 18]);
  assert.deepEqual([48_676.4, 1560.2, 0.110788].map(roundRate), [48_700, 1560, 0.111]);
  assert.deepEqual([5.65, 1398, 48_676, 0.1108].map(rateDecimals), [4, 1, 1, 5]);
});

test("a period's prices are matched to their assets by the oracle's mask", () => {
  // As Reflector stored them on 29 December 2026, without the coins it had no price for.
  const codes = "BTC ETH USDT XRP SOL USDC ADA AVAX DOT MATIC LINK DAI ATOM XLM UNI EURC".split(" ");
  const mask = new Uint8Array(32);
  mask.set([0xff, 0xe4]);
  const prices = Array.from({ length: 12 }, (_, i) => String(i));
  const found = pricesIn({ mask, prices }, codes);
  assert.deepEqual([found.BTC, found.LINK, found.XLM, found.EURC], [0n, 8n, 9n, 11n]);
  assert.equal(found.MATIC, undefined);
  assert.deepEqual(pricesIn({ mask, prices: prices.slice(1) }, codes), {});
});

test("a stronger currency ends below its line, and a stronger coin above", () => {
  assert.deepEqual(["BRL", "BTC"].map(pairOf), ["USD/BRL", "BTC/USD"]);
  assert.deepEqual(["BRL", "BTC"].map((c) => placeOf("Stronger", c)), ["below", "above"]);
  for (const code of ["BRL", "BTC"]) {
    for (const place of /** @type {const} */ (["above", "below"])) assert.equal(placeOf(sideAt(place, code), code), place);
    // The contract calls a higher oracle price Stronger, whatever people quote.
    const [line, end] = [toOraclePrice(100, code), toOraclePrice(101, code)];
    assert.equal(placeOf(end > line ? "Stronger" : "Weaker", code), "above");
  }
  assert.notEqual(oracleFor("BRL"), oracleFor("BTC"));
});

const TIMES = { records: 1, closeAt: 1_800_000_000, lineAt: 1_800_000_300, settleAt: 1_800_000_900 };

test("a quick market takes its line five minutes after closing and settles ten minutes later", () => {
  assert.equal(isQuick(TIMES), true);
  assert.equal(isQuick({ ...TIMES, records: 6 }), false);
  assert.equal(isQuick({ ...TIMES, closeAt: TIMES.closeAt - 300 }), false);
  assert.equal(isQuick({ ...TIMES, settleAt: TIMES.settleAt + 300 }), false);
  // On the first contract, which has no such line, betting closed two minutes before the result.
  assert.equal(isQuick({ records: 1, closeAt: 1_800_000_780, settleAt: 1_800_000_900 }), true);
  assert.equal(isQuick({ records: 1, closeAt: 1_800_000_600, settleAt: 1_800_000_900 }), false);
});

test("only the first contract always waits ten minutes to settle", () => {
  const { settleAt } = TIMES;
  assert.deepEqual([settlesFrom({ settleAt }), dueAt({ settleAt })], [settleAt + SETTLE_DELAY, settleAt + SETTLE_DELAY]);
  for (const lineAt of [TIMES.lineAt, null]) {
    assert.deepEqual([settlesFrom({ settleAt, lineAt }), dueAt({ settleAt, lineAt })], [settleAt, settleAt + PRICE_LAG]);
  }
});

test("a market's number says which contract it is on", () => {
  const both = marketsOf({ markets: "NEW", firstMarket: 1000, previous: { markets: "OLD" } });
  assert.deepEqual([0, 999, 1000, 5000].map(both.contractOf), ["OLD", "OLD", "NEW", "NEW"]);
  assert.equal(marketsOf({ markets: "ONLY" }).contractOf(3), "ONLY");
});
