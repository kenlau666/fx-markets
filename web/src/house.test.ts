import assert from "node:assert/strict";
import { test } from "node:test";
import { type HouseMoney, findHouseMoney } from "./house.ts";

/** Look for "H" in markets given as one letter per bet. Resolves to how many bets each request read. */
async function look(chain: Record<number, string>, known: HouseMoney, missing = 0) {
  const requests: number[] = [];
  const markets = Object.entries(chain).map(([id, bets]) => ({ id: Number(id), bets: bets.length }));
  await findHouseMoney(markets, known, "H", async (refs) => {
    requests.push(refs.length);
    return refs.slice(0, refs.length - missing).map(({ marketId, id }) => ({ marketId, user: chain[marketId][id] }));
  });
  return requests;
}
const nothing = (): HouseMoney => ({ markets: new Set(), read: new Map() });

test("a market is ours if the house bet on it, and only then", async () => {
  const known = nothing();
  await look({ 1: "HH", 2: "ab", 3: "aHbH", 4: "" }, known);
  assert.deepEqual([...known.markets], [1, 3]);
});

test("getting in before the house doesn't hide its market", async () => {
  const known = nothing();
  assert.deepEqual(await look({ 1: "aaaaaaHH", 2: "HH" + "a".repeat(300) }, known), [12, 2]);
  assert.deepEqual([...known.markets].sort(), [1, 2]);
});

test("each bet is read once, and new ones when they come", async () => {
  const known = nothing();
  await look({ 1: "abc", 2: "HH" }, known);
  assert.deepEqual(await look({ 1: "abc", 2: "HHa" }, known), []);
  assert.deepEqual(await look({ 1: "abcH", 2: "HHa" }, known), [1]);
  assert.deepEqual([...known.markets].sort(), [1, 2]);
});

test("a market stuffed with bets is read only so far", async () => {
  const known = nothing();
  assert.deepEqual(await look({ 1: "a".repeat(5000) }, known), [6, 194]);
  assert.deepEqual(await look({ 1: "a".repeat(6000) }, known), []);
});

test("bets that a server doesn't have yet are looked for again", async () => {
  const known = nothing();
  await look({ 1: "aH" }, known, 1);
  assert.equal(known.markets.size, 0);
  await look({ 1: "aH" }, known);
  assert.equal(known.markets.has(1), true);
});
