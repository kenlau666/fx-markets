// Copies Reflector FX prices from Stellar mainnet into the testnet mirror oracle.
//
//   RELAYER_SECRET=S... node relay.mjs          # keep running, check every minute
//   RELAYER_SECRET=S... node relay.mjs --once   # one pass, then exit
//
// Each pass reads the last 20 mainnet periods (100 minutes) for every mirrored
// currency, and writes every period newer than the mirror's last_timestamp, oldest
// first, with its mainnet timestamp. The first pass backfills up to 100 minutes.
import { Keypair, xdr } from "@stellar/stellar-sdk";
import {
  TESTNET,
  assetScVal,
  fmtTime,
  i128,
  invoke,
  mainnetPrices,
  mirrorAssets,
  read,
  u64,
} from "./lib.mjs";

const RECORDS = 20; // Reflector returns null above about 21
const POLL_MS = 60_000;

const secret = process.env.RELAYER_SECRET;
if (!secret) {
  console.error("Set RELAYER_SECRET (e.g. RELAYER_SECRET=$(stellar keys show fx-relayer))");
  process.exit(1);
}
const relayer = Keypair.fromSecret(secret);

async function pass() {
  const [codes, lastRaw] = await Promise.all([
    mirrorAssets(),
    read(TESTNET, TESTNET.mirror, "last_timestamp"),
  ]);
  const last = Number(lastRaw);

  // timestamp -> Map(code -> price)
  const byTs = new Map();
  const results = await Promise.allSettled(codes.map((c) => mainnetPrices(c, RECORDS)));
  results.forEach((r, i) => {
    if (r.status === "rejected") {
      console.warn(`  ${codes[i]}: mainnet read failed: ${r.reason.message}`);
      return;
    }
    for (const { timestamp, price } of r.value) {
      if (timestamp <= last) continue;
      if (!byTs.has(timestamp)) byTs.set(timestamp, new Map());
      byTs.get(timestamp).set(codes[i], price);
    }
  });

  const pending = [...byTs.keys()].sort((a, b) => a - b);
  if (pending.length === 0) {
    console.log(`${fmtTime(Date.now() / 1000 | 0)} up to date (mirror at ${last ? fmtTime(last) : "empty"})`);
    return;
  }
  for (const ts of pending) {
    const prices = byTs.get(ts);
    const assets = [...prices.keys()];
    const { hash } = await invoke(
      TESTNET,
      TESTNET.mirror,
      relayer,
      "set_prices",
      u64(ts),
      xdr.ScVal.scvVec(assets.map(assetScVal)),
      xdr.ScVal.scvVec(assets.map((c) => i128(prices.get(c)))),
    );
    console.log(`${fmtTime(ts)} wrote ${assets.length} prices  tx ${hash}`);
  }
}

const once = process.argv.includes("--once");
do {
  try {
    await pass();
  } catch (e) {
    console.error(`pass failed: ${e.message}`);
    if (once) process.exit(1);
  }
  if (!once) await new Promise((r) => setTimeout(r, POLL_MS));
} while (!once);
