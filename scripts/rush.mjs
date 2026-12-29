// How many bets land when they all arrive at once? Deploys its own contracts on testnet,
// then has many throwaway accounts bet on one market at the same moment. No keys needed.
//
//   node rush.mjs          # 16 bets at once, 3 times
//   node rush.mjs 40 5     # 40 bets at once, 5 times
import { readFileSync } from "node:fs";
import { Asset, Keypair, Operation } from "@stellar/stellar-sdk";
import {
  TESTNET, UNIT, invoke, loadMarketBets, loadMarkets, marketParams, placeBet, submit, toOraclePrice,
} from "./lib.mjs";
import { deployMarkets, deployMirror, fund, onboard } from "./testbed.mjs";

const [bettors = 16, rounds = 3] = process.argv.slice(2).map(Number);
const dep = JSON.parse(readFileSync(new URL("../deployments/testnet.json", import.meta.url), "utf8"));

const issuer = Keypair.random();
await fund(issuer);
const tusd = new Asset("TUSD", issuer.publicKey());
await submit(TESTNET, issuer, Operation.createStellarAssetContract({ asset: tusd }), "token");
const { value: mirror } = await deployMirror(issuer, dep.mirrorWasmHash, ["BRL"]);
const { value: markets } = await deployMarkets(issuer, (dep.lineAfterClosing ?? dep).marketsWasmHash, {
  token: tusd.contractId(TESTNET.passphrase), mirror, feeBps: dep.feeBps, feeTo: dep.feeTo,
});
const keys = Array.from({ length: bettors }, () => Keypair.random());
for (let i = 0; i < keys.length; i += 8) {
  await Promise.all(keys.slice(i, i + 8).map(async (k) => {
    await fund(k);
    await onboard(k, tusd, issuer, "1000");
  }));
}
console.log(`${bettors} accounts ready; markets contract ${markets}`);

let lost = 0;
for (let round = 1; round <= rounds; round++) {
  const settleAt = Math.ceil(Date.now() / 300_000) * 300 + 7200;
  const terms = { currency: "BRL", strike: toOraclePrice(5.65, "BRL"), closeAt: settleAt - 3600, settleAt, records: 1, minRecords: 1 };
  const id = Number((await invoke(TESTNET, markets, issuer, "create_market", marketParams(terms))).value);

  const started = Date.now();
  const retries = [];
  const results = await Promise.allSettled(keys.map(async (k, i) => {
    await placeBet(markets, k, { id, closeAt: terms.closeAt }, i % 2 ? "Stronger" : "Weaker", UNIT, {
      onRetry: (e) => retries.push(e.outcome),
    });
    return (Date.now() - started) / 1000;
  }));

  const [m] = await loadMarkets(markets, [id]);
  const bets = await loadMarketBets(markets, m);
  const times = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : [])).sort((a, b) => a - b);
  // The chain has the last word: every bet reported as placed is there, once.
  const honest = bets.length === times.length && new Set(bets.map((b) => b.user)).size === bets.length;
  lost += bettors - bets.length;
  console.log(
    `round ${round}: ${bets.length} of ${bettors} landed, median ${times[times.length >> 1]?.toFixed(0)} s, ` +
    `slowest ${times.at(-1)?.toFixed(0)} s, ${retries.length} sent again (${[...new Set(retries)].join(", ") || "none"})` +
    (honest ? "" : "  MISMATCH with the chain"),
  );
  for (const r of results) if (r.status === "rejected") console.log(`  lost: ${r.reason.message}`);
  if (!honest) process.exitCode = 1;
}
console.log(lost ? `${lost} bets were lost` : "no bet was lost");
if (lost) process.exitCode = 1;
