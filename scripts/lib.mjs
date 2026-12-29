// Reading mainnet Reflector and writing the testnet mirror. Everything shared with
// the web app lives in ../client and is re-exported here.
import { xdr } from "@stellar/stellar-sdk";
import { MAINNET, RESOLUTION, TESTNET, assetScVal, fmtTime, i128, invoke, isCrypto, oracleFor, read, u32, u64 } from "@fx-markets/client";
import { currenciesTrade } from "./targets.mjs";

export * from "@fx-markets/client";

// tlock-js prints every drand signature it fetches; keep that out of the scripts' output.
const print = console.log;
console.log = (...args) => String(args[0]).startsWith("beacon received") || print(...args);

/** The mirror's asset codes, e.g. ["BRL", "MXN", ...]. */
export async function mirrorAssets(mirror = TESTNET.mirror) {
  const assets = await read(TESTNET, mirror, "assets");
  // scValToNative turns `Other(BRL)` into ["Other", "BRL"].
  return assets.map((a) => a[1]);
}

/** Last N mainnet Reflector records for one asset, newest first ([] if none). */
export async function mainnetPrices(code, records, ask = read) {
  const out = await ask(MAINNET, oracleFor(code), "prices", assetScVal(code), u32(records));
  return (out ?? []).map((p) => ({ price: BigInt(p.price), timestamp: Number(p.timestamp) }));
}

/**
 * What the usual read left out: currencies missing from a period, and whole periods that
 * are still needed and can still be added.
 */
export function missingPrices(byTs, periods, last, codes) {
  const wanted = new Set([...byTs.keys(), ...periods.filter((ts) => ts > last)]);
  return [...wanted].flatMap((ts) => codes.filter((c) => !byTs.get(ts)?.has(c)).map((code) => ({ ts, code })));
}

/** How long a period waits for an oracle it can do without. Markets settle after ten minutes. */
const PATIENCE = 4 * 60;
/** And for the one that the markets of that moment settle on. Without its price, they would end in a refund. */
const LONG_PATIENCE = 60 * 60;

/**
 * Can this period be written now? Currencies and coins come from two oracles, and a price that
 * is left out can't be added later. So wait until each has got there, but not for long: if one
 * is down, the other's markets should settle. While currencies trade, theirs is the one to wait
 * for, and while they are shut it's the coins'. Coins never hold up currencies that trade again.
 * @param {number} ts
 * @param {{ coins: boolean, latest: number, failingSince?: number }[]} oracles What each has:
 * its latest period, and since when it can't be read, if it can't. One bad request isn't enough.
 * @param {number} now
 */
export const canWrite = (ts, oracles, now) => oracles.every(({ coins, latest, failingSince }) => {
  if (failingSince === undefined && latest >= ts) return true;
  const needed = coins ? !currenciesTrade(ts) && !currenciesTrade(now) : currenciesTrade(ts);
  return now >= Math.max(ts, failingSince ?? 0) + (needed ? LONG_PATIENCE : PATIENCE);
});

/**
 * One relay pass: copy every mainnet Reflector period newer than the mirror's
 * last_timestamp (and not older than `since`) into a testnet mirror, oldest first,
 * keeping mainnet's timestamps. Only the mirror's admin can write.
 *
 * One read covers the last 100 minutes. `periods` lists older timestamps that must
 * not be skipped (the prices an unsettled market settles on); mainnet keeps 24 hours.
 * A price skipped now can't be added later, so if any read of an oracle fails, periods wait
 * for it as `canWrite` says. Pass the same `failing` every time, or they wait forever.
 * Returns the number of periods written, or throws after writing them if an oracle couldn't
 * be read.
 */
export async function relayOnce({
  mirror = TESTNET.mirror, keypair, codes, since = 0, records = 20, periods = [], failing = new Map(),
  log = console.log, ask = read, send = invoke, clock = () => Date.now() / 1000, // so that tests need no network
}) {
  const [allCodes, lastRaw] = await Promise.all([
    codes ?? mirrorAssets(mirror),
    ask(TESTNET, mirror, "last_timestamp"),
  ]);
  const last = Math.max(Number(lastRaw), since - 1);
  if (clock() < last + RESOLUTION) return 0; // no newer period can exist yet

  const oracles = [...Map.groupBy(allCodes, oracleFor)].map(([id, its]) => ({
    id, codes: its, coins: isCrypto(its[0]), latest: 0, prices: [], error: undefined, failingSince: undefined,
  }));
  /** Do this for each oracle that has been read so far. A failure is only its own. */
  const each = (fn) => Promise.all(oracles.filter((o) => !o.error).map((o) => fn(o).catch((e) => { o.error = e; })));

  // Asked first, so that whatever they say is there, the reads below find.
  await each(async (o) => { o.latest = Number(await ask(MAINNET, o.id, "last_timestamp")); });
  await each(async (o) => {
    const found = await Promise.all(o.codes.map((c) => mainnetPrices(c, records, ask)));
    o.prices = found.flatMap((list, i) => list.map((p) => ({ ...p, code: o.codes[i] }))).filter((p) => p.timestamp > last);
  });
  // Ask for what is still missing by name: older periods, and currencies that were read just
  // before a new period came out. What mainnet doesn't have now, it never will.
  const found = byPeriod(oracles);
  await each(async (o) => {
    for (const { ts, code } of missingPrices(found, periods, last, o.codes)) {
      const p = await ask(MAINNET, o.id, "price", assetScVal(code), u64(ts));
      if (p && Number(p.timestamp) === ts) o.prices.push({ code, timestamp: ts, price: BigInt(p.price) });
    }
  });

  const now = clock();
  for (const o of oracles) {
    if (o.error) failing.set(o.id, failing.get(o.id) ?? now);
    else failing.delete(o.id);
    o.failingSince = failing.get(o.id);
  }

  const byTs = byPeriod(oracles);
  let written = 0;
  for (const ts of [...byTs.keys()].sort((a, b) => a - b)) {
    if (!canWrite(ts, oracles, now)) break; // a later one would shut it out for good
    const prices = byTs.get(ts);
    const assets = [...prices.keys()];
    const { hash } = await send(
      TESTNET,
      mirror,
      keypair,
      "set_prices",
      u64(ts),
      xdr.ScVal.scvVec(assets.map(assetScVal)),
      xdr.ScVal.scvVec(assets.map((c) => i128(prices.get(c)))),
    );
    log(`${fmtTime(ts)} wrote ${assets.length} prices  tx ${hash}`);
    written++;
  }
  const down = oracles.find((o) => o.error);
  if (down) throw new Error(`can't read ${down.coins ? "coins" : "currencies"} from Reflector: ${down.error.message}`);
  return written;
}

/** timestamp -> Map(code -> price) */
function byPeriod(oracles) {
  const byTs = new Map();
  for (const { code, timestamp, price } of oracles.flatMap((o) => o.prices)) {
    if (!byTs.has(timestamp)) byTs.set(timestamp, new Map());
    byTs.get(timestamp).set(code, price);
  }
  return byTs;
}
