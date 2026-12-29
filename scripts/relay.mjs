// Copies Reflector's prices from Stellar mainnet into the testnet mirror oracle.
//
//   RELAYER_SECRET=S... node relay.mjs          # keep running, check every minute
//   RELAYER_SECRET=S... node relay.mjs --once   # one pass, then exit
//
// Each pass reads the last 20 mainnet periods (100 minutes) for every mirrored
// currency, and writes every period newer than the mirror's last_timestamp, oldest
// first, with its mainnet timestamp. The first pass backfills up to 100 minutes.
import { Keypair } from "@stellar/stellar-sdk";
import { fmtTime, read, relayOnce, TESTNET } from "./lib.mjs";

const POLL_MS = 60_000;

const secret = process.env.RELAYER_SECRET;
if (!secret) {
  console.error("Set RELAYER_SECRET (e.g. RELAYER_SECRET=$(stellar keys show fx-relayer))");
  process.exit(1);
}
const keypair = Keypair.fromSecret(secret);

const failing = new Map();
const once = process.argv.includes("--once");
do {
  try {
    if ((await relayOnce({ keypair, failing })) === 0) {
      const last = Number(await read(TESTNET, TESTNET.mirror, "last_timestamp"));
      console.log(`${fmtTime((Date.now() / 1000) | 0)} up to date (mirror at ${last ? fmtTime(last) : "empty"})`);
    }
  } catch (e) {
    console.error(`pass failed: ${e.message}`);
    if (once) process.exit(1);
  }
  if (!once) await new Promise((r) => setTimeout(r, POLL_MS));
} while (!once);
