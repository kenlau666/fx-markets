import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bet, Market } from "@fx-markets/client";
import { betState } from "./bet-state.ts";

const market: Market = {
  id: 1, currency: "BRL", strike: 1n, closeAt: 1000, settleAt: 4600, records: 6, minRecords: 3,
  outcome: "Pending", pool: 60n, bets: 2, opened: 0, stronger: 0n, weaker: 0n, settlePrice: 0n, recordsUsed: 0, settledAt: 0,
};
const bet: Bet = { marketId: 1, id: 0, user: "G", stake: 20n, commitment: "", sealed: new Uint8Array(), paid: false };
const step = (m: Partial<Market>, b: Partial<Bet>, now: number, settles: "yes" | "no" | "unknown" = "yes") =>
  betState({ ...market, ...m }, { ...bet, ...b }, now, 0, settles);

test("before settlement: sealed, openable, waiting, settleable", () => {
  assert.equal(step({}, {}, 1029).step, "sealed"); // seals open 30 s after betting closes
  assert.equal(step({}, {}, 1030).step, "openable");
  assert.equal(step({}, { pick: "Weaker" }, 5199).step, "waiting");
  assert.equal(step({}, { pick: "Weaker" }, 5200).step, "settleable");
});

test("after settlement, claims wait until every pick is open", () => {
  const m = { outcome: "Weaker", settledAt: 5200, opened: 1, weaker: 20n } as const;
  assert.equal(step(m, { pick: "Weaker" }, 5300).step, "counting");
  assert.equal(step(m, {}, 5300).step, "openable");
});

test("won, lost, refunded and paid", () => {
  const m = { outcome: "Weaker", settledAt: 5200, opened: 2, weaker: 20n, stronger: 40n } as const;
  assert.deepEqual(step(m, { pick: "Weaker" }, 5300), { step: "owed", amount: 60n, refund: false });
  assert.deepEqual(step(m, { pick: "Weaker", paid: true }, 5300), { step: "paid", amount: 60n, refund: false });
  assert.equal(step(m, { pick: "Stronger" }, 5300).step, "lost");
  assert.deepEqual(step({ ...m, weaker: 0n }, { pick: "Stronger" }, 5300), { step: "owed", amount: 20n, refund: true });
  assert.deepEqual(step({ outcome: "Void", settledAt: 5200 }, {}, 5300), { step: "owed", amount: 20n, refund: true });
});

test("nobody is told to settle while the contract would refuse", () => {
  assert.equal(step({}, { pick: "Weaker" }, 5200, "no").step, "priceless");
  assert.equal(step({}, { pick: "Weaker" }, 5200, "unknown").step, "settling");
  assert.equal(step({}, { pick: "Weaker" }, 5199, "no").step, "waiting");
});
