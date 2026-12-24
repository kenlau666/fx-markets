import assert from "node:assert/strict";
import { test } from "node:test";
import { landed, lossInDollars, suggestedContracts, suggestedRate } from "./cover-math.ts";

const ana = { dollars: 2000, spot: 5.7, strike: 5.55, payout: 10, premium: 1.5 };

test("the loss is the extra dollars needed to get the same amount", () => {
  const loss = lossInDollars(2000, 5.7, 5.4);
  assert.ok(Math.abs((2000 + loss) * 5.4 - 2000 * 5.7) < 1e-6);
  assert.equal(lossInDollars(2000, 5.7, 5.9), 0);
});

test("the suggestion makes up twice the fall to the strike, after paying for itself", () => {
  assert.ok(Math.abs(suggestedRate(ana) - 5.4) < 1e-9);
  const n = suggestedContracts(ana); // loses $111.11; each contract nets $8.50
  assert.equal(n, 14);
  const whole = ana.dollars * ana.spot;
  assert.ok(landed(ana, 5.4, n) >= whole);
  assert.ok(landed(ana, 5.4, n - 1) < whole);
});

test("a strike above today's rate still suggests one contract", () => {
  assert.equal(suggestedContracts({ ...ana, strike: 5.8 }), 1);
});

test("cover pays only below the strike, and the premium is always spent", () => {
  assert.equal(landed(ana, 5.55, 12), 1982 * 5.55); // a tie never pays
  assert.equal(landed(ana, 5.54, 12), 2102 * 5.54);
});
