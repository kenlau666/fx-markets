// Keeps the shared testnet deployment usable. One pass, then exit; run it on a timer.
//
//   RELAYER_SECRET=S... KEEPER_SECRET=S... node keep.mjs
//
// 1. Copies new mainnet Reflector prices to the mirror (relayer key).
// 2. Settles every series that is due. Anyone could; this just makes sure someone does.
// 3. Withdraws the keeper's own collateral and premiums from settled series.
// 4. Keeps cover on sale: for each currency, one series settling in 1-2 days and one
//    on a Friday 3-10 days away, with an offer at the test seller's quote.
//
// The keeper is an ordinary seller with no special rights in the contract. Every step
// is safe to repeat, so a pass that fails halfway is completed by the next one.
import { readFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import {
  RESOLUTION, SETTLE_DELAY, TESTNET, UNIT, VOID_AFTER,
  address, assetScVal, chanceBelow, fmtTime, i128, invoke, loadSeries, quote, read, relayOnce,
  roundStrikeBelow, seriesParams, toOraclePrice, toRate, u32, u64,
} from "./lib.mjs";
import { stockTargets } from "./targets.mjs";

const { cover: COVER } = JSON.parse(
  readFileSync(new URL("../deployments/testnet.json", import.meta.url), "utf8"),
);
const CURRENCIES = ["BRL", "MXN", "NGN", "PHP", "INR"];
const PAYOUT = 10n * UNIT;
const RECORDS = 6; // settle on a 30-minute average
const MIN_RECORDS = 3;
const CLOSE_BEFORE = 3600; // trading closes an hour before settlement
const STOCK = 20; // contracts per offer
const MAX_REQUOTES = 10; // leave room for other sellers in a series
const RECENT_SERIES = 200;
const STALE = 30 * 60;

const relayer = Keypair.fromSecret(need("RELAYER_SECRET"));
const keeper = Keypair.fromSecret(need("KEEPER_SECRET"));
const me = keeper.publicKey();
const now = () => Math.floor(Date.now() / 1000);

let failures = 0;
let series = await recentSeries();

await attempt("relay", () => relayOnce({ keypair: relayer, periods: periodsToSettle(series) }));
const mirrorAt = Number(await read(TESTNET, TESTNET.mirror, "last_timestamp"));
await settleDue();
series = await recentSeries();
await withdrawMine();
if (now() - mirrorAt < STALE) {
  for (const currency of CURRENCIES) await attempt(`stock ${currency}`, () => stock(currency));
} else {
  console.warn(`mirror is stale (${fmtTime(mirrorAt)}), so nothing is quoted`);
}
console.log(`done: mirror at ${fmtTime(mirrorAt)}, ${failures} step(s) to retry next pass`);
if (now() - mirrorAt >= STALE) process.exitCode = 1;

// ---------- steps ----------

async function recentSeries() {
  const count = Number(await read(TESTNET, COVER, "series_count"));
  const first = Math.max(0, count - RECENT_SERIES);
  return loadSeries(COVER, Array.from({ length: count - first }, (_, i) => first + i));
}

/** Past periods that unsettled series will average, so a late pass can't skip them. */
function periodsToSettle(all) {
  const t = now();
  const wanted = all
    .filter((s) => s.outcome === "Pending" && s.settleAt > t - VOID_AFTER)
    .flatMap((s) => Array.from({ length: s.records }, (_, k) => s.settleAt - k * RESOLUTION));
  return [...new Set(wanted)].filter((ts) => ts <= t - RESOLUTION);
}

async function settleDue() {
  for (const s of series) {
    if (s.outcome !== "Pending" || now() < s.settleAt + SETTLE_DELAY) continue;
    // Settling before the last period is mirrored would average fewer prices.
    if (mirrorAt < s.settleAt && now() < s.settleAt + VOID_AFTER) continue;
    await attempt(`settle #${s.id}`, async () => {
      const { value, hash } = await invoke(TESTNET, COVER, keeper, "settle", u64(s.id));
      console.log(`settled #${s.id} ${s.currency}: ${value[0]}  tx ${hash}`);
    });
  }
}

async function withdrawMine() {
  for (const s of series) {
    if (s.outcome === "Pending") continue;
    for (const o of s.offers) {
      if (o.seller !== me || o.withdrawn || o.quantity === 0) continue;
      await attempt(`withdraw offer ${o.id}`, async () => {
        const { value } = await invoke(TESTNET, COVER, keeper, "withdraw", u64(o.id));
        console.log(`withdrew ${Number(value) / Number(UNIT)} TUSD from offer ${o.id}`);
      });
    }
  }
}

async function stock(currency) {
  const spot = await read(TESTNET, TESTNET.mirror, "lastprice", assetScVal(currency));
  if (!spot || now() - Number(spot.timestamp) > STALE) return;
  const spotRate = toRate(spot.price);
  const priceOf = (s) =>
    quote(chanceBelow({ currency, spotRate, strikeRate: toRate(s.strike), seconds: s.settleAt - now() }), PAYOUT);

  for (const s of series) {
    if (s.currency === currency && s.outcome === "Pending" && now() < s.closeAt - 60) {
      await dropBadQuotes(s, priceOf(s));
    }
  }
  for (const { settleAt, sigmas } of stockTargets(now())) {
    // Anyone can create series, so only reuse one with the usual terms and a sane strike.
    const usable = series.filter(
      (s) =>
        s.currency === currency && s.settleAt === settleAt && s.outcome === "Pending" &&
        s.paysIf === "Above" && s.payout === PAYOUT && s.records === RECORDS &&
        s.minRecords === MIN_RECORDS && s.closeAt === settleAt - CLOSE_BEFORE && priceOf(s),
    );
    if (usable.some((s) => s.offers.some((o) => o.seller === me && o.sold < o.quantity))) continue;
    const reuse = usable.find((s) => s.offers.length < MAX_REQUOTES);
    const terms = reuse ?? {
      currency, payout: PAYOUT, settleAt, closeAt: settleAt - CLOSE_BEFORE,
      records: RECORDS, minRecords: MIN_RECORDS,
      strike: toOraclePrice(roundStrikeBelow({ currency, spotRate, seconds: settleAt - now(), sigmas })),
    };
    const premium = priceOf(terms);
    if (!premium) continue;
    const id = reuse
      ? reuse.id
      : Number((await invoke(TESTNET, COVER, keeper, "create_series", seriesParams(terms))).value);
    await invoke(TESTNET, COVER, keeper, "offer", address(me), u64(id), i128(premium), u32(STOCK));
    console.log(
      `offered ${STOCK} × #${id}: USD/${currency} below ${toRate(terms.strike).toPrecision(5)} ` +
        `at ${fmtTime(settleAt)}, ${Number(premium) / Number(UNIT)} TUSD each`,
    );
  }
}

/** Cancel what's left of offers the rate has moved away from. */
async function dropBadQuotes(s, fair) {
  for (const o of s.offers) {
    if (o.seller !== me || o.sold === o.quantity) continue;
    const tooCheap = !fair || o.premium * 115n < fair * 100n; // below the fair chance
    const tooDear = fair && o.premium * 100n > fair * 150n;
    if (!tooCheap && !tooDear) continue;
    await invoke(TESTNET, COVER, keeper, "cancel", u64(o.id));
    o.quantity = o.sold;
    console.log(`cancelled offer ${o.id}: its price no longer fits today's rate`);
  }
}

// ---------- helpers ----------

async function attempt(what, fn) {
  try {
    await fn();
  } catch (e) {
    failures++;
    console.warn(`${what}: ${e.message.split("\n")[0]}`);
  }
}

function need(name) {
  const v = process.env[name];
  if (!v) {
    console.error(`Set ${name}`);
    process.exit(1);
  }
  return v;
}
