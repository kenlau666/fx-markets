// Keeps the shared testnet deployment running.
//
//   RELAYER_SECRET=S... KEEPER_SECRET=S... node keep.mjs          # one pass, then exit
//   RELAYER_SECRET=S... KEEPER_SECRET=S... node keep.mjs --loop   # pass after pass, for KEEP_MINUTES
//
// Each pass:
// 1. Copies new mainnet Reflector prices to the mirror (relayer key). Coins' prices only while
//    they are needed: see 5.
// 2. Settles every market that is due, and sets the line of those whose price for it is in.
// 3. Opens every sealed pick in markets where betting has closed.
// 4. Pays every bet that is owed money, so winners don't have to come back.
// 5. Opens new markets on five currencies and puts the same house stake on both sides,
//    so there is always something to win. In a loop it also keeps a quick market open,
//    where a visitor can see a bet through to the payout; one pass alone couldn't. While
//    currency markets are shut, that one is on bitcoin, ether or lumens.
//
// If deployments/testnet.json names a previous contract, bets there are still settled and paid.
// Nothing new is opened on it.
//
// Steps 3 and 4 are open to anyone, and so is 2 once its price is mirrored; this just makes
// sure someone does them. The keeper has no special rights in the contract, and can't read
// a pick before betting closes either. What to do when is decided in keeper.mjs. Every step
// is safe to repeat, so whatever one pass fails to do, the next one does.
import { readFileSync } from "node:fs";
import { Keypair, hash, xdr } from "@stellar/stellar-sdk";
import {
  TESTNET, UNIT, VOID_AFTER, address, assetScVal, claimsOpen, fmtTime, invoke, isQuick, marketParams, marketsOf,
  mirrorAssets, openBet, pairOf, placeBet, rateDecimals, read, relayOnce, setLine, toRate, u32, u64,
} from "./lib.mjs";
import {
  betsToPay, existing, existingQuick, houseSides, isLive, lineDue, nextPassIn, noPrice, onlyRefund, ownMarkets, periodsToSettle, pickQuick, picksDue, quickTerms, settleDue,
  usualTerms,
} from "./keeper.mjs";
import { coinsNeeded, marketTimes, quickAssets, quickTimes } from "./targets.mjs";

const deployment = JSON.parse(readFileSync(new URL("../deployments/testnet.json", import.meta.url), "utf8"));
const { markets: MARKETS, mirrorOracle: MIRROR, currencies: CURRENCIES, whenShut: COINS, token: TOKEN, feeBps: FEE_BPS } = deployment;
const { contractOf, loadBets, loadMarkets, recentIds } = marketsOf(deployment);
const HOUSE_STAKE = 25n * UNIT; // on each side
const QUICK_STAKE = 10n * UNIT;
const RESERVE = 5000n * UNIT; // kept for the longer markets
const HISTORY = 19; // periods; about an hour and a half
const STALE = 30 * 60;
const PASS_BUDGET = 7 * 60; // seconds; what is left then waits for the next pass
const PICKS_BUDGET = 3 * 60; // so that a crowded market leaves time for the rest

const relayer = Keypair.fromSecret(need("RELAYER_SECRET"));
const keeper = Keypair.fromSecret(need("KEEPER_SECRET"));
const now = () => Math.floor(Date.now() / 1000);
/** When the last pass may start. */
const until = process.argv.includes("--loop") ? now() + 60 * minutes(process.env.KEEP_MINUTES ?? "60") : 0;

/** Markets there is nothing left to do on. */
const done = new Set();
let markets = [];
/** Markets that have no price to settle on, and wait for their refund. */
const refunds = new Set();
/** Markets whose price for the line never came. */
const lineless = new Set();
/** Markets this run created, in case betting on them failed. */
const created = [];
/** Is there more to do already? Then the next pass comes at once. */
let unfinished = false;
let failures = 0;
/** Oracles that can't be read, and since when. */
const failing = new Map();
let passStarted = 0;

let stopping = false;
let wake = () => {};
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    stopping = true; // after the step in hand
    wake();
  });
}

for (;;) {
  let healthy = false;
  try {
    healthy = await pass();
  } catch (e) {
    console.warn(`pass failed: ${reason(e)}`);
  }
  // The last pass decides: a stale mirror or a failed pass at the end is worth a red mark.
  process.exitCode = healthy ? 0 : 1;
  const wait = unfinished ? 0 : nextPassIn(markets, now());
  if (stopping || now() + wait > until) break;
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, wait * 1000);
    wake = () => resolve(clearTimeout(timer));
  });
  if (stopping) break;
}

/** One pass. Resolves to whether the mirror is up to date. */
async function pass() {
  passStarted = now();
  failures = 0;
  unfinished = false;
  await refresh();
  await attempt("relay", relay);
  const mirrorAt = Number(await read(TESTNET, MIRROR, "last_timestamp"));
  await settle(mirrorAt);
  await setLines(mirrorAt);
  await openPicks();
  await refresh();
  await payOut();
  const fresh = now() - mirrorAt < STALE;
  if (fresh) await stock();
  else console.warn(`mirror is stale (${fmtTime(mirrorAt)}), so no markets are opened`);
  console.log(`${fmtTime(now())} pass done in ${now() - passStarted} s: mirror at ${fmtTime(mirrorAt)}, ${failures} step(s) to retry`);
  return fresh;
}

// ---------- steps ----------

/** Copy prices to the mirror: the currencies', and the coins' while they are needed. */
async function relay() {
  const coins = coinsNeeded(now(), markets) ? COINS : [];
  if (coins.length) await attempt("add coins to the mirror", () => addToMirror(coins));
  const known = await mirrorAssets(MIRROR);
  const codes = [...CURRENCIES, ...coins.filter((c) => known.includes(c))];
  await relayOnce({ mirror: MIRROR, keypair: relayer, codes, periods: periodsToSettle(markets, now()), failing });
}

/** The mirror takes prices only for the assets on its list. This adds what is missing, once and for good. */
async function addToMirror(codes) {
  const known = await mirrorAssets(MIRROR);
  const missing = codes.filter((c) => !known.includes(c)); // adding one twice would fail
  if (!missing.length) return;
  await invoke(TESTNET, MIRROR, relayer, "add_assets", xdr.ScVal.scvVec(missing.map(assetScVal)));
  console.log(`the mirror now takes prices for ${missing.join(", ")}`);
}

/** Load the markets there is still something to do on. */
async function refresh() {
  const loaded = await loadMarkets((await recentIds()).filter((id) => !done.has(id)));
  for (const m of loaded) if (!isLive(m, now())) done.add(m.id);
  // Someone is likely watching the quick ones, so they go first in every step.
  markets = loaded.filter((m) => !done.has(m.id)).sort((a, b) => Number(isQuick(b)) - Number(isQuick(a)));
}

/** The bets of several markets, in one go. */
async function betsOf(some) {
  const refs = some.flatMap((m) => Array.from({ length: m.bets }, (_, id) => ({ marketId: m.id, id })));
  return Map.groupBy(await loadBets(refs), (b) => b.marketId);
}

async function openPicks() {
  const due = markets.filter((m) => picksDue(m, now()));
  const bets = await betsOf(due);
  for (const m of due) {
    for (const bet of bets.get(m.id) ?? []) {
      if (bet.pick) continue;
      if (until && now() - passStarted > PICKS_BUDGET) return void (unfinished = true);
      await attempt(`open bet ${bet.id} of #${m.id}`, async () => {
        const { side } = await openBet(contractOf(m.id), keeper, bet);
        console.log(`opened bet ${bet.id} of #${m.id} ${m.currency}: ${side}`);
      });
    }
  }
}

async function settle(mirrorAt) {
  const due = markets.filter((m) => settleDue(m, mirrorAt, now()) && !(refunds.has(m.id) && now() < m.settleAt + VOID_AFTER));
  for (const m of due) {
    await attempt(`settle #${m.id}`, async () => {
      const { value, hash: tx } = await invoke(TESTNET, contractOf(m.id), keeper, "settle", u64(m.id)).catch((e) => {
        if (onlyRefund(m, reason(e), now())) refunds.add(m.id);
        throw e;
      });
      m.outcome = value[0]; // so that no later step in this pass asks for its line
      console.log(`settled #${m.id} ${m.currency}: ${value[0]}  tx ${tx}`);
    });
  }
}

async function setLines(mirrorAt) {
  for (const m of markets.filter((m) => lineDue(m, mirrorAt, now()) && !lineless.has(m.id))) {
    await attempt(`set the line of #${m.id}`, async () => {
      const { value } = await setLine(contractOf(m.id), keeper, m.id).catch((e) => {
        if (noPrice(reason(e), m.lineAt, now())) lineless.add(m.id);
        throw e;
      });
      const rate = toRate(value, m.currency);
      console.log(`line of #${m.id} ${m.currency}: ${rate.toFixed(rateDecimals(rate))}`);
    });
  }
}

async function payOut() {
  const settled = markets.filter((m) => m.outcome !== "Pending");
  const bets = await betsOf(settled);
  for (const m of settled) {
    const owed = betsToPay(m, bets.get(m.id) ?? [], FEE_BPS, now());
    if (!owed.length && claimsOpen(m, now())) done.add(m.id);
    for (const bet of owed) {
      await attempt(`pay bet ${bet.id} of #${m.id}`, async () => {
        const { value } = await invoke(TESTNET, contractOf(m.id), keeper, "claim", u64(m.id), u32(bet.id));
        console.log(`paid ${Number(value) / Number(UNIT)} TUSD for bet ${bet.id} of #${m.id}`);
      });
    }
  }
}

/** Keep a market open for each currency and settlement time, with house money on both sides. */
async function stock() {
  const pending = markets.filter((m) => m.outcome === "Pending" && contractOf(m.id) === MARKETS);
  const bets = await betsOf(pending);
  const houseBets = (m) => (bets.get(m.id) ?? []).filter((b) => b.user === keeper.publicKey()).length;
  const own = ownMarkets(pending, created, houseBets);
  await attempt("quick market", () => stockQuick(own, houseBets));
  let opened = false;
  for (const currency of CURRENCIES) {
    // One currency's new markets take a minute, and quick markets can't wait for all five.
    if (opened && until) return void (unfinished = true);
    await attempt(`new ${currency} markets`, async () => {
      const spot = await read(TESTNET, MIRROR, "lastprice", assetScVal(currency));
      if (!spot || now() - Number(spot.timestamp) > STALE) return;
      for (const times of marketTimes(now())) {
        const terms = usualTerms(currency, times);
        const found = existing(own, terms, now());
        const market = found ?? await create(terms);
        await addHouseBets(market, houseBets(market), HOUSE_STAKE);
        if (!found) opened = true;
      }
    });
  }
}

async function stockQuick(own, houseBets) {
  const times = quickTimes(now(), until);
  if (!times) return;
  let market = existingQuick(own, times.settleAt);
  if (!market) {
    const balance = await read(TESTNET, TOKEN.contract, "balance", address(keeper.publicKey()));
    if (balance < RESERVE) throw new Error("not enough house money");
    const history = await Promise.all(quickAssets(times, CURRENCIES, COINS).map(async (c) => {
      const prices = (await read(TESTNET, MIRROR, "prices", assetScVal(c), u32(HISTORY))) ?? [];
      return [c, prices.map((p) => ({ price: BigInt(p.price), timestamp: Number(p.timestamp) }))];
    }));
    const pick = pickQuick(Object.fromEntries(history), now());
    if (!pick) return console.log("no quick market: prices are standing still");
    market = await create(quickTerms(pick, times));
  }
  await addHouseBets(market, houseBets(market), QUICK_STAKE);
}

async function create(terms) {
  const { value } = await invoke(TESTNET, MARKETS, keeper, "create_market", marketParams(terms));
  console.log(`new ${isQuick(terms) ? "quick " : ""}market #${value}: ${pairOf(terms.currency)} from ${fmtTime(terms.lineAt)} to ${fmtTime(terms.settleAt)}`);
  const market = { ...terms, id: Number(value) };
  created.push(market);
  return market;
}

/** One on each side, in an order that only the keeper's key can tell. */
async function addHouseBets(market, placed, stake) {
  const odd = hash(Buffer.concat([keeper.rawSecretKey(), Buffer.from(`house bet ${market.id}`)]))[0] & 1;
  for (const side of houseSides(placed, !odd)) {
    if (now() < market.closeAt) await placeBet(MARKETS, keeper, market, side, stake);
  }
}

// ---------- helpers ----------

async function attempt(what, fn) {
  if (stopping || now() - passStarted > PASS_BUDGET) {
    failures++;
    return;
  }
  try {
    await fn();
  } catch (e) {
    failures++;
    console.warn(`${what}: ${reason(e)}`);
  }
}

function reason(e) {
  return String(e?.message ?? JSON.stringify(e)).split("\n")[0];
}

/** Without this check, a typo would mean a loop that never ends. */
function minutes(text) {
  const n = Number(text);
  if (n > 0 && Number.isFinite(n)) return n;
  console.error("KEEP_MINUTES must be a number above 0");
  process.exit(1);
}

function need(name) {
  const v = process.env[name];
  if (!v) {
    console.error(`Set ${name}`);
    process.exit(1);
  }
  return v;
}
