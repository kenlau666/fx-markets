// Keeps the shared testnet deployment running. One pass, then exit; run it on a timer.
//
//   RELAYER_SECRET=S... KEEPER_SECRET=S... node keep.mjs
//
// 1. Copies new mainnet Reflector prices to the mirror (relayer key).
// 2. Opens every sealed pick in markets where betting has closed.
// 3. Settles every market that is due.
// 4. Pays every bet that is owed money, so winners don't have to come back.
// 5. Opens new markets on five currencies and puts the same house stake on both sides,
//    so there is always something to win.
//
// Steps 2 to 4 are open to anyone; this just makes sure someone does them. The keeper has
// no special rights in the contract, and can't read a pick before betting closes either.
// Every step is safe to repeat, so a pass that fails halfway is completed by the next one.
import { readFileSync } from "node:fs";
import { Keypair, hash } from "@stellar/stellar-sdk";
import {
  RESOLUTION, SEAL_MARGIN, SETTLE_DELAY, TESTNET, UNIT, VOID_AFTER,
  assetScVal, claimsOpen, fmtTime, invoke, loadMarketBets, loadMarkets, loadUserBets, marketParams,
  openBet, payoutOf, placeBet, read, relayOnce, roundRate, toOraclePrice, toRate, u32, u64,
} from "./lib.mjs";
import { CLOSE_BEFORE, marketTimes } from "./targets.mjs";

const { markets: MARKETS, feeBps: FEE_BPS } = JSON.parse(
  readFileSync(new URL("../deployments/testnet.json", import.meta.url), "utf8"),
);
const CURRENCIES = ["BRL", "MXN", "NGN", "PHP", "INR"];
const RECORDS = 6; // settle on a 30-minute average
const MIN_RECORDS = 3;
const HOUSE_STAKE = 25n * UNIT; // on each side
const RECENT_MARKETS = 200;
const STALE = 30 * 60;
const TIME_BUDGET = 7 * 60_000; // the hosted job is stopped after nine minutes

const relayer = Keypair.fromSecret(need("RELAYER_SECRET"));
const keeper = Keypair.fromSecret(need("KEEPER_SECRET"));
const now = () => Math.floor(Date.now() / 1000);
const startedAt = Date.now();

let failures = 0;
let markets = await recentMarkets();

await attempt("relay", () => relayOnce({ keypair: relayer, periods: periodsToSettle() }));
const mirrorAt = Number(await read(TESTNET, TESTNET.mirror, "last_timestamp"));
await openPicks();
await settleDue();
markets = await recentMarkets();
await payOut();
if (now() - mirrorAt < STALE) {
  for (const currency of CURRENCIES) await attempt(`new ${currency} markets`, () => stock(currency));
} else {
  console.warn(`mirror is stale (${fmtTime(mirrorAt)}), so no markets are opened`);
}
console.log(`done: mirror at ${fmtTime(mirrorAt)}, ${failures} step(s) to retry next pass`);
if (now() - mirrorAt >= STALE) process.exitCode = 1;

// ---------- steps ----------

async function recentMarkets() {
  const count = Number(await read(TESTNET, MARKETS, "market_count"));
  const first = Math.max(0, count - RECENT_MARKETS);
  return loadMarkets(MARKETS, Array.from({ length: count - first }, (_, i) => first + i));
}

/** Past periods that unsettled markets will average, so a late pass can't skip them. */
function periodsToSettle() {
  const t = now();
  const wanted = markets
    .filter((m) => m.outcome === "Pending" && m.bets > 0 && m.settleAt > t - VOID_AFTER)
    .flatMap((m) => Array.from({ length: m.records }, (_, k) => m.settleAt - k * RESOLUTION));
  return [...new Set(wanted)].filter((ts) => ts <= t - RESOLUTION);
}

async function openPicks() {
  for (const m of markets) {
    if (m.opened === m.bets || now() < m.closeAt + SEAL_MARGIN + 10 || claimsOpen(m, now())) continue;
    for (const bet of await loadMarketBets(MARKETS, m)) {
      if (bet.pick) continue;
      await attempt(`open bet ${bet.id} of #${m.id}`, async () => {
        const { side } = await openBet(MARKETS, keeper, bet);
        console.log(`opened bet ${bet.id} of #${m.id} ${m.currency}: ${side}`);
      });
    }
  }
}

async function settleDue() {
  for (const m of markets) {
    if (m.outcome !== "Pending" || m.bets === 0 || now() < m.settleAt + SETTLE_DELAY) continue;
    // Settling before the last period is mirrored would average fewer prices.
    if (mirrorAt < m.settleAt && now() < m.settleAt + VOID_AFTER) continue;
    await attempt(`settle #${m.id}`, async () => {
      const { value, hash: tx } = await invoke(TESTNET, MARKETS, keeper, "settle", u64(m.id));
      console.log(`settled #${m.id} ${m.currency}: ${value[0]}  tx ${tx}`);
    });
  }
}

async function payOut() {
  for (const m of markets) {
    if (m.bets === 0 || !claimsOpen(m, now())) continue;
    for (const bet of await loadMarketBets(MARKETS, m)) {
      if (bet.paid || payoutOf(m, bet, FEE_BPS) === 0n) continue;
      await attempt(`pay bet ${bet.id} of #${m.id}`, async () => {
        const { value } = await invoke(TESTNET, MARKETS, keeper, "claim", u64(m.id), u32(bet.id));
        console.log(`paid ${Number(value) / Number(UNIT)} TUSD for bet ${bet.id} of #${m.id}`);
      });
    }
  }
}

async function stock(currency) {
  const spot = await read(TESTNET, TESTNET.mirror, "lastprice", assetScVal(currency));
  if (!spot || now() - Number(spot.timestamp) > STALE) return;
  const rate = toRate(spot.price);
  const mine = await loadUserBets(MARKETS, keeper.publicKey());
  const houseBets = (m) => mine.filter((b) => b.marketId === m.id).length;

  for (const settleAt of marketTimes(now())) {
    const closeAt = settleAt - CLOSE_BEFORE;
    // Anyone can create markets, so only adopt one with the usual terms and a sane strike.
    const usual = markets.filter(
      (m) =>
        m.currency === currency && m.settleAt === settleAt && m.closeAt === closeAt &&
        m.records === RECORDS && m.minRecords === MIN_RECORDS,
    );
    let market = usual.find(houseBets) ?? usual.find((m) => Math.abs(toRate(m.strike) / rate - 1) < 0.005);
    if (!market) {
      const terms = {
        currency, closeAt, settleAt, records: RECORDS, minRecords: MIN_RECORDS,
        strike: toOraclePrice(roundRate(rate)),
      };
      const { value } = await invoke(TESTNET, MARKETS, keeper, "create_market", marketParams(terms));
      market = { ...terms, id: Number(value) };
      console.log(`new market #${market.id}: USD/${currency} ${roundRate(rate)} at ${fmtTime(settleAt)}`);
    }
    for (let n = houseBets(market); n < 2; n++) {
      await placeBet(MARKETS, keeper, market, houseSide(market.id, n), HOUSE_STAKE);
    }
  }
}

/** Both sides once, in an order that only the keeper's key can tell. */
function houseSide(marketId, n) {
  const first = hash(Buffer.concat([keeper.rawSecretKey(), Buffer.from(`house bet ${marketId}`)]))[0] & 1;
  return (first + n) % 2 === 0 ? "Stronger" : "Weaker";
}

// ---------- helpers ----------

async function attempt(what, fn) {
  if (Date.now() - startedAt > TIME_BUDGET) {
    failures++;
    return;
  }
  try {
    await fn();
  } catch (e) {
    failures++;
    console.warn(`${what}: ${String(e.message ?? JSON.stringify(e)).split("\n")[0]}`);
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
