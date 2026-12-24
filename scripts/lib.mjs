// Reading mainnet Reflector and writing the testnet mirror. Everything shared with
// the web app lives in ../client and is re-exported here.
import { xdr } from "@stellar/stellar-sdk";
import { MAINNET, TESTNET, assetScVal, fmtTime, i128, invoke, read, u32, u64 } from "@fx-markets/client";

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
  const out = await withRetries(() =>
    read(MAINNET, MAINNET.oracle, "prices", assetScVal(code), u32(records)));
  return (out ?? []).map((p) => ({ price: BigInt(p.price), timestamp: Number(p.timestamp) }));
}

/** The public mainnet RPC sheds load now and then, and a skipped price can't be added later. */
async function withRetries(fn, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= tries) throw e;
      await new Promise((r) => setTimeout(r, 1500 * i));
    }
  }
}

/**
 * One relay pass: copy every mainnet Reflector period newer than the mirror's
 * last_timestamp (and not older than `since`) into a testnet mirror, oldest first,
 * keeping mainnet's timestamps. Only the mirror's admin can write.
 *
 * One read covers the last 100 minutes. `periods` lists older timestamps that must
 * not be skipped (the prices an unsettled market settles on); mainnet keeps 24 hours.
 * Returns the number of periods written.
 */
export async function relayOnce({
  mirror = TESTNET.mirror, keypair, codes, since = 0, records = 20, periods = [],
  log = console.log, warn = console.warn,
}) {
  const [allCodes, lastRaw] = await Promise.all([
    codes ?? mirrorAssets(mirror),
    read(TESTNET, mirror, "last_timestamp"),
  ]);
  const last = Math.max(Number(lastRaw), since - 1);

  // timestamp -> Map(code -> price)
  const byTs = new Map();
  const results = await Promise.allSettled(allCodes.map((c) => mainnetPrices(c, records)));
  results.forEach((r, i) => {
    if (r.status === "rejected") {
      warn(`  ${allCodes[i]}: mainnet read failed: ${r.reason.message}`);
      return;
    }
    for (const { timestamp, price } of r.value) {
      if (timestamp <= last) continue;
      if (!byTs.has(timestamp)) byTs.set(timestamp, new Map());
      byTs.get(timestamp).set(allCodes[i], price);
    }
  });

  for (const ts of periods.filter((t) => t > last && !byTs.has(t))) {
    for (const code of allCodes) {
      const p = await withRetries(() =>
        read(MAINNET, MAINNET.oracle, "price", assetScVal(code), u64(ts)));
      if (!p || Number(p.timestamp) !== ts) continue;
      if (!byTs.has(ts)) byTs.set(ts, new Map());
      byTs.get(ts).set(code, BigInt(p.price));
    }
  }

  const pending = [...byTs.keys()].sort((a, b) => a - b);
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
