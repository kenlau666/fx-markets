// Reading mainnet Reflector and writing the testnet mirror. Everything shared with
// the web app lives in ../client and is re-exported here.
import { xdr } from "@stellar/stellar-sdk";
import { MAINNET, RESOLUTION, TESTNET, assetScVal, fmtTime, i128, invoke, oracleFor, read, u32, u64 } from "@fx-markets/client";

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
export async function mainnetPrices(code, records) {
  const out = await read(MAINNET, oracleFor(code), "prices", assetScVal(code), u32(records));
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

/** A period waits this long for an oracle that hasn't posted it yet. Markets settle after ten minutes. */
const PATIENCE = 4 * 60;

/**
 * Can this period be written now? Currencies and crypto come from two oracles, which don't
 * post at the same moment, and a price that is left out can't be added later. So wait until
 * each has got there, but not for long: if one is down, the other's markets should settle.
 * @param {number} ts @param {number[]} latest Each oracle's latest period. @param {number} now
 */
export const canWrite = (ts, latest, now) => now >= ts + PATIENCE || latest.every((l) => l >= ts);

/**
 * One relay pass: copy every mainnet Reflector period newer than the mirror's
 * last_timestamp (and not older than `since`) into a testnet mirror, oldest first,
 * keeping mainnet's timestamps. Only the mirror's admin can write.
 *
 * One read covers the last 100 minutes. `periods` lists older timestamps that must
 * not be skipped (the prices an unsettled market settles on); mainnet keeps 24 hours.
 * A price skipped now can't be added later, so if any read fails nothing is written.
 * Returns the number of periods written.
 */
export async function relayOnce({
  mirror = TESTNET.mirror, keypair, codes, since = 0, records = 20, periods = [],
  log = console.log,
}) {
  const [allCodes, lastRaw] = await Promise.all([
    codes ?? mirrorAssets(mirror),
    read(TESTNET, mirror, "last_timestamp"),
  ]);
  const last = Math.max(Number(lastRaw), since - 1);
  if (Date.now() / 1000 < last + RESOLUTION) return 0; // no newer period can exist yet

  // Asked first, so that whatever they say is there, the reads below find.
  const oracles = [...new Set(allCodes.map(oracleFor))];
  const latest = await Promise.all(oracles.map((o) => read(MAINNET, o, "last_timestamp").then(Number)));

  // timestamp -> Map(code -> price)
  const byTs = new Map();
  const results = await Promise.all(allCodes.map((c) => mainnetPrices(c, records)));
  results.forEach((prices, i) => {
    for (const { timestamp, price } of prices) {
      if (timestamp <= last) continue;
      if (!byTs.has(timestamp)) byTs.set(timestamp, new Map());
      byTs.get(timestamp).set(allCodes[i], price);
    }
  });

  // Ask for what is still missing by name: older periods, and currencies that were read just
  // before a new period came out. What mainnet doesn't have now, it never will.
  for (const { ts, code } of missingPrices(byTs, periods, last, allCodes)) {
    const p = await read(MAINNET, oracleFor(code), "price", assetScVal(code), u64(ts));
    if (!p || Number(p.timestamp) !== ts) continue;
    if (!byTs.has(ts)) byTs.set(ts, new Map());
    byTs.get(ts).set(code, BigInt(p.price));
  }

  const pending = [...byTs.keys()].filter((ts) => canWrite(ts, latest, Date.now() / 1000)).sort((a, b) => a - b);
  for (const ts of pending) {
    const prices = byTs.get(ts);
    const assets = [...prices.keys()];
    const { hash } = await invoke(
      TESTNET,
      mirror,
      keypair,
      "set_prices",
      u64(ts),
      xdr.ScVal.scvVec(assets.map(assetScVal)),
      xdr.ScVal.scvVec(assets.map((c) => i128(prices.get(c)))),
    );
    log(`${fmtTime(ts)} wrote ${assets.length} prices  tx ${hash}`);
  }
  return pending.length;
}
