import assert from "node:assert/strict";
import { test } from "node:test";
import { scValToNative } from "@stellar/stellar-sdk";
import {
  OPEN_WINDOW, UNIT, claimsOpen, commitmentHash, marketParams, openSeal, payoutOf, roundRate, sealPick,
  drandKey, sealRound, toOraclePrice, toRate,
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
  for (const rate of [5.652, 1450, 89.95]) {
    assert.ok(Math.abs(toRate(toOraclePrice(rate)) / rate - 1) < 1e-9);
  }
  assert.deepEqual([5.6527, 1452.3, 89.97, 58.71, 17.982].map(roundRate), [5.655, 1450, 89.95, 58.7, 18]);
});
