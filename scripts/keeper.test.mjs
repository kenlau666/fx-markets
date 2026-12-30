import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { scValToNative } from "@stellar/stellar-sdk";
import { MAINNET, OPEN_WINDOW, SETTLE_DELAY, TESTNET, UNIT, VOID_AFTER, isQuick, toOraclePrice } from "@fx-markets/client";
import {
  betsToPay, existing, existingQuick, houseSides, isLive, lineDue, nextPassIn, noPrice, onlyRefund, ownMarkets, periodsToSettle, pickQuick, picksDue, quickTerms, settleDue,
  usualTerms,
} from "./keeper.mjs";
import { canWrite, missingPrices, relayOnce } from "./lib.mjs";

const S = 1_800_000_000; // a settlement time, on an oracle period
/** @returns {any} */
const market = (more = {}) => ({
  id: 1, currency: "BRL", strike: toOraclePrice(5.65, "BRL"), closeAt: S - 3600, settleAt: S, records: 6, minRecords: 6,
  outcome: "Pending", pool: 50n * UNIT, bets: 2, opened: 0, stronger: 0n, weaker: 0n, settlePrice: 0n, settledAt: 0,
  ...more,
});
/** One on the new contract, whose line is the price an hour before it settles. @returns {any} */
const lined = (more = {}) => market({ strike: 0n, closeAt: S - 3900, lineAt: S - 3600, ...more });
const TIMES = { closeAt: S - 3900, lineAt: S - 3600, settleAt: S };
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

test("it fetches the period the line is taken from, until there is a line", () => {
  assert.deepEqual(periodsToSettle([lined({ records: 1 })], S - 3300), [S - 3600]);
  assert.deepEqual(periodsToSettle([lined({ records: 1 })], S + 300), [S - 3600, S]);
  assert.deepEqual(periodsToSettle([lined({ records: 1, strike: 1n })], S + 300), [S]);
});

test("the line is set once its price is on testnet, and only once", () => {
  assert.equal(lineDue(lined(), S - 3600, S - 3560), true);
  assert.equal(lineDue(lined(), S - 3900, S - 3560), false); // the price isn't there yet
  assert.equal(lineDue(lined(), S - 3600, S - 3601), false); // the chain's clock may not be there yet
  assert.equal(lineDue(lined({ strike: 1n }), S, S), false);
  assert.equal(lineDue(lined({ bets: 0 }), S, S), false);
  assert.equal(lineDue(lined({ outcome: "Void" }), S, S), false);
  assert.equal(lineDue(market(), S, S), false); // the first contract has no such thing
  assert.equal(lineDue(market({ lineAt: null }), S, S), false); // set at the opening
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

test("the new contract settles as soon as the last price is mirrored", () => {
  assert.equal(settleDue(lined(), S, S), true);
  assert.equal(settleDue(lined(), S - 300, S + SETTLE_DELAY), false);
  assert.equal(settleDue(lined(), S, S - 1), false);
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
  const terms = usualTerms("BRL", { ...TIMES, closeAt: S - 7200 });
  const old = lined({ minRecords: 3 }); // another closing time and minimum
  assert.equal(existing([old], terms, S - 7201), old);
  assert.equal(existing([market({ records: 1 })], terms, S - 7201), undefined); // another kind of market
  assert.equal(existing([market({ settleAt: S + 21_600 })], terms, S - 7201), undefined);
  assert.equal(existing([old], terms, old.closeAt), undefined); // too late to bet on it
  assert.equal(existing([market({ currency: "MXN" })], terms, S - 7201), undefined);
});

test("new markets need every price in the window", () => {
  const terms = usualTerms("BRL", TIMES);
  assert.equal(terms.records, 6);
  assert.equal(terms.minRecords, 6);
  assert.deepEqual([terms.strike, terms.lineAt], [0n, S - 3600]); // and no line until betting has closed
});

test("the keeper never backs a stranger's market, even one with the usual terms", () => {
  const terms = usualTerms("BRL", TIMES);
  const same = market({ ...terms, id: 5 });
  const skewed = market({ ...terms, id: 6, strike: toOraclePrice(5.67, "BRL") }); // 0.35% away: nearly decided
  assert.deepEqual(ownMarkets([same, skewed], [], house()), []);
  const mine = market({ ...terms, id: 7 });
  assert.deepEqual(ownMarkets([same, skewed, mine], [], house(7)), [mine]);
  assert.equal(existing(ownMarkets([same, skewed, mine], [], house(7)), terms, S - 3901), mine);
});

test("a market this run created is found again if betting on it failed, so there is no second one", () => {
  const terms = usualTerms("BRL", TIMES);
  const created = { ...terms, id: 8 };
  const onChain = market({ ...terms, id: 8, bets: 0 });
  const stranger = market({ ...terms, id: 9 });
  assert.equal(existing(ownMarkets([stranger, onChain], [created], house()), terms, S - 3901), created);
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
  // Reflector posts a price some 24 to 44 seconds after its time.
  assert.equal(nextPassIn([lined()], S - 3600 + 20), 25);
  assert.equal(nextPassIn([lined({ strike: 1n })], S - 3600 + 20), 60);
  assert.equal(nextPassIn([lined()], S + 20), 25);
});

/** Prices for the last periods, newest first, from rates given oldest first. @param {number[]} rates */
const prices = (rates, newest = S, code = "BRL") =>
  rates.map((r, i) => ({ price: toOraclePrice(r, code), timestamp: newest - (rates.length - 1 - i) * 300 })).reverse();
const wobble = (/** @type {number} */ rate, /** @type {number} */ size) =>
  prices(Array.from({ length: 19 }, (_, i) => rate * (1 + size * Math.sin(i))));

test("a quick market uses the currency that has moved most", () => {
  const history = { BRL: wobble(5.65, 0.0002), MXN: wobble(19.9, 0.0006), INR: wobble(93, 0.0003) };
  assert.equal(pickQuick(history, S + 200), "MXN");
});

test("a currency that stands still, or whose price is old, is never picked", () => {
  const still = prices(Array(19).fill(5.65));
  const steps = prices(Array.from({ length: 19 }, (_, i) => 5.65 + 0.01 * Math.floor(i / 6))); // rare, large moves
  assert.equal(pickQuick({ BRL: still, MXN: steps, NGN: [] }, S), undefined);
  assert.equal(pickQuick({ BRL: wobble(5.65, 0.000001) }, S), undefined);
  assert.equal(pickQuick({ BRL: wobble(5.65, 0.001) }, S + 601), undefined);
  assert.equal(pickQuick({ BRL: wobble(5.65, 0.001).slice(0, 8) }, S), undefined); // too little to go on
  assert.equal(pickQuick({ BRL: wobble(5.65, 0.001) }, S + 600), "BRL");
});

test("a coin can be picked as well", () => {
  assert.equal(pickQuick({ BTC: prices(Array.from({ length: 19 }, (_, i) => 48_600 + 40 * Math.sin(i)), S, "BTC") }, S), "BTC");
});

test("a period is written once both oracles have it, or one has kept the other waiting too long", () => {
  const weekday = Date.parse("2027-01-12T12:00:00Z") / 1000, saturday = Date.parse("2027-01-16T12:00:00Z") / 1000;
  for (const [t, coinsLate] of /** @type {const} */ ([[weekday, true], [saturday, false]])) {
    const at = (/** @type {number} */ other) => [{ coins: !coinsLate, latest: t }, { coins: coinsLate, latest: other }];
    assert.equal(canWrite(t, at(t + 300), t + 40), true);
    assert.equal(canWrite(t, at(t - 300), t + 239), false);
    assert.equal(canWrite(t, at(t - 300), t + 240), true);
    // The one that this moment's markets settle on is worth an hour.
    const needed = [{ coins: !coinsLate, latest: t - 300 }, { coins: coinsLate, latest: t }];
    assert.equal(canWrite(t, needed, t + 3599), false);
    assert.equal(canWrite(t, needed, t + 3600), true);
  }
  // Except that coins stop holding up currencies as soon as those trade again.
  const sunday = Date.parse("2027-01-17T21:50:00Z") / 1000;
  const late = [{ coins: false, latest: sunday }, { coins: true, latest: 0 }];
  assert.equal(canWrite(sunday, late, sunday + 599), false);
  assert.equal(canWrite(sunday, late, sunday + 600), true);
});

test("in quiet hours a small move is enough, but a price that rarely changes still isn't", () => {
  const quiet = wobble(19.9, 0.00003); // moves of about 0.003%, as on Christmas Eve
  const jumpy = prices(Array.from({ length: 19 }, (_, i) => 5.65 + 0.01 * (i >> 1))); // changes every other period
  assert.equal(pickQuick({ MXN: quiet }, S), "MXN");
  assert.equal(pickQuick({ BRL: jumpy, MXN: quiet }, S), "MXN");
  assert.equal(pickQuick({ BRL: jumpy }, S), undefined);
  assert.equal(pickQuick({ MXN: quiet, NGN: wobble(1398, 0.0003) }, S), "NGN"); // livelier comes first
});

test("the keeper only takes up a quick market of its own", () => {
  const terms = quickTerms("MXN", { closeAt: S - 900, lineAt: S - 600, settleAt: S });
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

/**
 * A keeper copying prices once a minute, with oracles that can fail.
 * @param {string} start @param {(t: number, coins: boolean, fn: string) => boolean} fails @param {string[]} [codes]
 */
function copying(start, fails, codes = ["BRL", "MXN", "BTC"]) {
  const begin = Date.parse(start) / 1000;
  let time = begin, last = begin - 300;
  /** @type {Map<number, { codes: string, after: number }>} */
  const mirror = new Map();
  /** @type {string[]} */
  const errors = [];
  const failing = new Map();
  const newest = () => Math.floor((time - 30) / 300) * 300;
  /** @type {any} */
  const ask = async (/** @type {any} */ _, /** @type {string} */ id, /** @type {string} */ fn, /** @type {any} */ __, /** @type {any} */ arg) => {
    if (id === "mirror") return last;
    if (fails(time, id === MAINNET.cryptoOracle, fn)) throw new Error("down");
    if (fn === "last_timestamp") return newest();
    if (fn === "price") {
      const timestamp = Number(scValToNative(arg));
      return timestamp <= newest() ? { price: 1n, timestamp } : undefined;
    }
    return Array.from({ length: 20 }, (_, k) => ({ price: 1n, timestamp: newest() - k * 300 }));
  };
  /** @type {any} */
  const send = async (/** @type {any} */ _, /** @type {any} */ __, /** @type {any} */ ___, /** @type {any} */ ____, /** @type {any} */ ts, /** @type {any} */ assets) => {
    last = Number(scValToNative(ts));
    mirror.set(last, { codes: scValToNative(assets).map((/** @type {string[]} */ a) => a[1]).join(" "), after: time - last });
    return { hash: "" };
  };
  const run = async (/** @type {number} */ minutes, periods = /** @type {number[]} */ ([])) => {
    for (const end = time + minutes * 60; time < end; time += 60) {
      await relayOnce({ mirror: "mirror", keypair: undefined, codes, periods, failing, log: () => {}, ask, send, clock: () => time })
        .catch((e) => errors.push(e.message));
    }
  };
  return { begin, mirror, errors, run, skip: (/** @type {number} */ minutes) => { time += minutes * 60; } };
}
const FAILURES = [["last_timestamp"], ["prices"], ["price"], ["last_timestamp", "prices", "price"]];

test("currencies are copied in time to settle when coins can't be read, however that fails", async () => {
  for (const fns of FAILURES) {
    // Coins are also missing from old periods here, so that they are asked for by name.
    const k = copying("2027-01-15T18:30:00Z", (_, coins, fn) => coins && fns.includes(fn));
    await k.run(120, [k.begin]);
    for (let ts = k.begin; ts < k.begin + 110 * 60; ts += 300) {
      const got = k.mirror.get(ts);
      assert.ok(got?.codes.startsWith("BRL MXN"), `${fns}: nothing at ${ts}`);
      assert.ok(got.after < SETTLE_DELAY - 120, `${fns}: ${got.after} s`);
    }
    if (fns[0] !== "price") assert.match(k.errors[0], /can't read coins/);
  }
});

test("coins are copied in time to settle at a weekend when currencies can't be read", async () => {
  for (const fns of FAILURES) {
    const k = copying("2027-01-16T12:00:00Z", (_, coins, fn) => !coins && fns.includes(fn));
    await k.run(120, [k.begin]);
    for (let ts = k.begin; ts < k.begin + 110 * 60; ts += 300) {
      const got = k.mirror.get(ts);
      assert.ok(got?.codes.endsWith("BTC") && got.after < SETTLE_DELAY - 120, `${fns}: ${JSON.stringify(got)}`);
    }
  }
});

test("a bad request, or half an hour of them, loses no currency price", async () => {
  for (const minutes of [1, 30]) {
    const from = Date.parse("2027-01-15T18:30:00Z") / 1000;
    const k = copying("2027-01-15T18:30:00Z", (t, coins) => !coins && t >= from + 1200 && t < from + 1200 + minutes * 60);
    await k.run(90);
    assert.ok(k.mirror.size >= 17);
    for (const { codes } of k.mirror.values()) assert.equal(codes, "BRL MXN BTC");
  }
});

test("nor does one just after the keeper was away, at a weekend or not", async () => {
  for (const start of ["2027-01-15T18:30:00Z", "2027-01-16T12:00:00Z"]) {
    for (const bad of [true, false]) {
      const from = Date.parse(start) / 1000;
      const k = copying(start, (t, coins) => coins === bad && t === from + 45 * 60); // the first thing it asks
      k.skip(45);
      await k.run(10);
      assert.equal(k.errors.length, 1);
      assert.ok(k.mirror.size >= 10);
      for (const { codes } of k.mirror.values()) assert.equal(codes, "BRL MXN BTC");
    }
  }
});

test("the last currency prices before the weekend aren't lost to the coins that follow", async () => {
  const from = Date.parse("2027-01-15T20:30:00Z") / 1000, shut = from + 1800;
  const k = copying("2027-01-15T20:30:00Z", (t, coins) => !coins && t >= from + 1200 && t < from + 3000);
  await k.run(70);
  for (let ts = from; ts < shut; ts += 300) assert.equal(k.mirror.get(ts)?.codes, "BRL MXN BTC");
  assert.ok(k.mirror.has(shut + 1800)); // and then it carries on
});

test("with only currencies to copy, nothing is written until they can be read", async () => {
  const from = Date.parse("2027-01-12T12:00:00Z") / 1000;
  const k = copying("2027-01-12T12:00:00Z", (t) => t < from + 80 * 60, ["BRL", "MXN"]);
  await k.run(79);
  assert.equal(k.mirror.size, 0);
  assert.match(k.errors[0], /can't read currencies/);
  await k.run(5);
  assert.ok(k.mirror.size >= 16);
});

test("a market without a price is left alone until its refund, unless the chain's clock is just behind", () => {
  const m = market();
  const notReady = "settle: HostError: Error(Contract, #112)";
  assert.equal(onlyRefund(m, notReady, S + SETTLE_DELAY + 2), false);
  assert.equal(onlyRefund(m, notReady, S + SETTLE_DELAY + 61), true);
  assert.equal(onlyRefund(m, "fetch failed", S + SETTLE_DELAY + 61), false);
  assert.equal(noPrice(notReady, S, S + 60), false);
  assert.equal(noPrice(notReady, S, S + 61), true); // the line's price never came
  assert.equal(noPrice("fetch failed", S, S + 61), false);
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
