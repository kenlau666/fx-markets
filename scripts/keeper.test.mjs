import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { OPEN_WINDOW, SETTLE_DELAY, TESTNET, UNIT, VOID_AFTER, isQuick, toOraclePrice, toRate } from "@fx-markets/client";
import {
  betsToPay, currenciesFirst, existing, existingQuick, houseSides, isLive, nextPassIn, ownMarkets, periodsToSettle, pickQuick, picksDue, quickTerms, settleDue,
  usualTerms,
} from "./keeper.mjs";
import { canWrite, missingPrices } from "./lib.mjs";

const S = 1_800_000_000; // a settlement time, on an oracle period
/** @returns {any} */
const market = (more = {}) => ({
  id: 1, currency: "BRL", strike: toOraclePrice(5.65, "BRL"), closeAt: S - 3600, settleAt: S, records: 6, minRecords: 6,
  outcome: "Pending", pool: 50n * UNIT, bets: 2, opened: 0, stronger: 0n, weaker: 0n, settlePrice: 0n, settledAt: 0,
  ...more,
});
/** @returns {any} */
const bet = (more = {}) => ({ marketId: 1, id: 0, user: "G", stake: 25n * UNIT, paid: false, ...more });

test("a market stays live until its winners have had time to be paid", () => {
  assert.equal(isLive(market(), S + 10 * 86_400), true); // unsettled: still a job to do
  const settled = market({ outcome: "Weaker", settledAt: S });
  assert.equal(isLive(settled, S + 86_400), true);
  assert.equal(isLive(settled, S + 4 * 86_400), false);
  assert.equal(isLive(market({ bets: 0 }), S - 3601), true); // someone may still bet
  assert.equal(isLive(market({ bets: 0 }), S - 3600), false);
});

test("a late pass fetches every period an unsettled market averages, once each", () => {
  const wanted = periodsToSettle([market(), market({ id: 2, currency: "MXN" })], S + 1000);
  assert.deepEqual(wanted.sort(), [5, 4, 3, 2, 1, 0].map((k) => S - k * 300));
});

test("it doesn't fetch periods that are too new, too old or not needed", () => {
  assert.deepEqual(periodsToSettle([market()], S), [1, 2, 3, 4, 5].map((k) => S - k * 300));
  assert.deepEqual(periodsToSettle([market()], S + VOID_AFTER), []); // it is void by now
  assert.deepEqual(periodsToSettle([market({ bets: 0 }), market({ outcome: "Void" })], S + 1000), []);
});

test("picks are opened once the key is out, and not when it no longer matters", () => {
  const m = market();
  assert.equal(picksDue(m, m.closeAt + 39), false);
  assert.equal(picksDue(m, m.closeAt + 40), true);
  assert.equal(picksDue(market({ opened: 2 }), S), false);
  const settled = market({ outcome: "Weaker", settledAt: S, opened: 1 });
  assert.equal(picksDue(settled, S + OPEN_WINDOW - 1), true);
  assert.equal(picksDue(settled, S + OPEN_WINDOW), false);
});

test("nothing settles before the last price is mirrored", () => {
  const due = S + SETTLE_DELAY;
  assert.equal(settleDue(market(), S, due - 1), false);
  assert.equal(settleDue(market(), S, due), true);
  assert.equal(settleDue(market(), S - 300, due), false);
  assert.equal(settleDue(market(), S - 300, S + VOID_AFTER), true); // then it is refunded
  assert.equal(settleDue(market({ bets: 0 }), S, due), false);
  assert.equal(settleDue(market({ outcome: "Weaker" }), S, due), false);
});

test("only bets that are owed money and haven't had it are paid", () => {
  const m = market({ outcome: "Weaker", settledAt: S, opened: 2, stronger: 25n * UNIT, weaker: 25n * UNIT });
  const bets = [bet({ pick: "Weaker" }), bet({ id: 1, pick: "Stronger" }), bet({ id: 2, pick: "Weaker", paid: true })];
  assert.deepEqual(betsToPay(m, bets, 200, S).map((b) => b.id), [0]);
  assert.deepEqual(betsToPay({ ...m, outcome: "Void" }, bets, 200, S).map((b) => b.id), [0, 1]);
  assert.deepEqual(betsToPay({ ...m, opened: 1 }, bets, 200, S), []); // the split isn't final
});

/** Counts house bets, given the ids of the markets that have them. @param {number[]} ids */
const house = (...ids) => (/** @type {any} */ m) => (ids.includes(m.id) ? 2 : 0);

test("the keeper finds its own market again, whatever terms it was opened with", () => {
  const terms = usualTerms("BRL", 5.7, { closeAt: S - 7200, settleAt: S });
  const old = market({ minRecords: 3 }); // other strike, closing time and minimum
  assert.equal(existing([old], terms, S - 7201), old);
  assert.equal(existing([market({ records: 1 })], terms, S - 7201), undefined); // another kind of market
  assert.equal(existing([market({ settleAt: S + 21_600 })], terms, S - 7201), undefined);
  assert.equal(existing([old], terms, old.closeAt), undefined); // too late to bet on it
  assert.equal(existing([market({ currency: "MXN" })], terms, S - 7201), undefined);
});

test("new markets need every price in the window", () => {
  const terms = usualTerms("BRL", 5.65, { closeAt: S - 3600, settleAt: S });
  assert.equal(terms.records, 6);
  assert.equal(terms.minRecords, 6);
});

test("the keeper never backs a stranger's market, even one with the usual terms", () => {
  const terms = usualTerms("BRL", 5.65, { closeAt: S - 3600, settleAt: S });
  const same = market({ ...terms, id: 5 });
  const skewed = market({ ...terms, id: 6, strike: toOraclePrice(5.67, "BRL") }); // 0.35% away: nearly decided
  assert.deepEqual(ownMarkets([same, skewed], [], house()), []);
  const mine = market({ ...terms, id: 7 });
  assert.deepEqual(ownMarkets([same, skewed, mine], [], house(7)), [mine]);
  assert.equal(existing(ownMarkets([same, skewed, mine], [], house(7)), terms, S - 3601), mine);
});

test("a market this run created is found again if betting on it failed, so there is no second one", () => {
  const times = { closeAt: S - 3600, settleAt: S };
  const terms = usualTerms("BRL", 5.65, times);
  const created = { ...terms, id: 8 };
  const onChain = market({ ...terms, id: 8, bets: 0 });
  // The rate has moved since, so the keeper would now choose another strike.
  const later = usualTerms("BRL", 5.72, times);
  const stranger = market({ ...later, id: 9 });
  assert.equal(existing(ownMarkets([stranger, onChain], [created], house()), later, S - 3601), created);
  // Once it has a house bet, what the chain says comes first, and it is listed once.
  assert.deepEqual(ownMarkets([stranger, onChain], [created], house(8)), [onChain]);
  // A run that starts afresh doesn't know an empty one is the keeper's.
  assert.deepEqual(ownMarkets([onChain], [], house()), []);
});

test("the next pass is a minute away, or sooner when something falls due", () => {
  assert.equal(nextPassIn([], S), 60);
  assert.equal(nextPassIn([market()], S), 60);
  assert.equal(nextPassIn([market()], S + SETTLE_DELAY - 25), 25);
  assert.equal(nextPassIn([market({ closeAt: S })], S + 38), 5); // never a busy loop
  assert.equal(nextPassIn([market({ bets: 0 })], S + SETTLE_DELAY - 25), 60);
});

/** Prices for the last periods, newest first, from rates given oldest first. @param {number[]} rates */
const prices = (rates, newest = S, code = "BRL") =>
  rates.map((r, i) => ({ price: toOraclePrice(r, code), timestamp: newest - (rates.length - 1 - i) * 300 })).reverse();
const wobble = (/** @type {number} */ rate, /** @type {number} */ size) =>
  prices(Array.from({ length: 19 }, (_, i) => rate * (1 + size * Math.sin(i))));

test("a quick market uses the currency that has moved most, at its latest rate", () => {
  const history = { BRL: wobble(5.65, 0.0002), MXN: wobble(19.9, 0.0006), INR: wobble(93, 0.0003) };
  const pick = pickQuick(history, S + 200);
  assert.equal(pick?.currency, "MXN");
  const latest = toRate(history.MXN[0].price, "MXN");
  assert.ok(Math.abs(toRate(pick.strike, "MXN") - latest) <= 0.0005001); // rounded to 19.890
});

test("a currency that stands still, or whose price is old, is never picked", () => {
  const still = prices(Array(19).fill(5.65));
  const steps = prices(Array.from({ length: 19 }, (_, i) => 5.65 + 0.01 * Math.floor(i / 6))); // rare, large moves
  assert.equal(pickQuick({ BRL: still, MXN: steps, NGN: [] }, S), undefined);
  assert.equal(pickQuick({ BRL: wobble(5.65, 0.000001) }, S), undefined);
  assert.equal(pickQuick({ BRL: wobble(5.65, 0.001) }, S + 601), undefined);
  assert.equal(pickQuick({ BRL: wobble(5.65, 0.001).slice(0, 8) }, S), undefined); // too little to go on
  assert.equal(pickQuick({ BRL: wobble(5.65, 0.001) }, S + 600)?.currency, "BRL");
});

test("a coin's line is a round number of dollars near its latest price", () => {
  const coin = pickQuick({ BTC: prices(Array.from({ length: 19 }, (_, i) => 48_600 + 40 * Math.sin(i)), S, "BTC") }, S);
  assert.ok(Math.abs(toRate(coin.strike, "BTC") - (48_600 + 40 * Math.sin(18))) < 0.051);
});

test("a period is written once both oracles have it, or one has kept the other waiting too long", () => {
  assert.equal(canWrite(S, [S, S + 300], S + 40), true);
  assert.equal(canWrite(S, [S, S - 300], S + 40), false);
  assert.equal(canWrite(S, [S, S - 300], S + 239), false);
  assert.equal(canWrite(S, [S, S - 300], S + 240), true);
  assert.ok(240 < SETTLE_DELAY); // in time for the markets that settle on it
});

test("in quiet hours a small move is enough, but a price that rarely changes still isn't", () => {
  const quiet = wobble(19.9, 0.00003); // moves of about 0.003%, as on Christmas Eve
  const jumpy = prices(Array.from({ length: 19 }, (_, i) => 5.65 + 0.01 * (i >> 1))); // changes every other period
  assert.equal(pickQuick({ MXN: quiet }, S)?.currency, "MXN");
  assert.equal(pickQuick({ BRL: jumpy, MXN: quiet }, S)?.currency, "MXN");
  assert.equal(pickQuick({ BRL: jumpy }, S), undefined);
  assert.equal(pickQuick({ MXN: quiet, NGN: wobble(1398, 0.0003) }, S)?.currency, "NGN"); // livelier comes first
});

test("the keeper only takes up a quick market of its own", () => {
  const terms = quickTerms({ currency: "MXN", strike: toOraclePrice(19.9, "MXN") }, { closeAt: S - 120, settleAt: S });
  const m = market({ ...terms, id: 9 });
  assert.equal(isQuick(m), true);
  assert.equal(isQuick(market()), false);
  assert.equal(existingQuick(ownMarkets([m], [], house(9)), S), m);
  assert.equal(existingQuick(ownMarkets([m], [], house()), S), undefined);
  const created = { ...terms, id: 9 };
  assert.equal(existingQuick(ownMarkets([m], [created], house()), S), created);
  assert.equal(existingQuick([market(), m], S + 600), undefined);
});

test("the keeper bets once on each side, however often it is interrupted", () => {
  for (const strongerFirst of [true, false]) {
    const both = houseSides(0, strongerFirst);
    assert.deepEqual([...both].sort(), ["Stronger", "Weaker"]);
    assert.deepEqual(houseSides(1, strongerFirst), [both[1]]);
    assert.deepEqual(houseSides(2, strongerFirst), []);
    assert.deepEqual(houseSides(3, strongerFirst), []);
  }
});

test("prices that are missing from a period are asked for by name", () => {
  const found = new Map([[S, new Map([["BRL", 1n]])], [S - 300, new Map([["BRL", 1n], ["MXN", 1n]])]]);
  assert.deepEqual(missingPrices(found, [S - 600], S - 900, ["BRL", "MXN"]), [
    { ts: S, code: "MXN" }, { ts: S - 600, code: "BRL" }, { ts: S - 600, code: "MXN" },
  ]);
  assert.deepEqual(missingPrices(new Map(), [S - 600], S - 600, ["BRL"]), []); // too late to add it
});

test("coins that can't be copied hold currencies up for two minutes at most", async () => {
  let time = S, broken = true;
  /** @type {string[]} */
  const copied = [];
  const copy = currenciesFirst(async (codes) => {
    if (broken && codes.includes("BTC")) throw new Error("no crypto oracle");
    copied.push(codes.join(" "));
  }, () => time);
  await assert.rejects(copy(["BRL"], ["BTC"]), /no crypto oracle/); // it may pass, and a price left out is lost
  time += 119;
  await assert.rejects(copy(["BRL"], ["BTC"]));
  assert.deepEqual(copied, []);
  time += 1;
  await copy(["BRL"], ["BTC"]);
  assert.deepEqual(copied, ["BRL"]);
  broken = false;
  await copy(["BRL"], ["BTC"]);
  assert.deepEqual(copied, ["BRL", "BRL BTC"]);
  // Together with the wait for a late oracle, it is well before markets settle.
  assert.ok(120 + 240 + 60 < SETTLE_DELAY);
});

test("when the currencies themselves can't be copied, that is reported", async () => {
  const copy = currenciesFirst(async () => { throw new Error("no network"); }, () => S);
  await assert.rejects(copy(["BRL"], []), /no network/);
});

test("the keeper writes to the mirror that is in the deployment file, and only adds the three coins there", () => {
  const live = JSON.parse(readFileSync(new URL("../deployments/testnet.json", import.meta.url), "utf8"));
  assert.equal(live.mirrorOracle, TESTNET.mirror); // what the app and `verify` read
  assert.deepEqual(live.whenShut, ["BTC", "ETH", "XLM"]);
});

test("the keeper starts, and asks for its keys", () => {
  const { RELAYER_SECRET, KEEPER_SECRET, ...env } = process.env;
  const { status, stderr } = spawnSync(process.execPath, ["keep.mjs"], { cwd: import.meta.dirname, env, encoding: "utf8" });
  assert.equal(status, 1);
  assert.match(stderr, /RELAYER_SECRET/);
});
