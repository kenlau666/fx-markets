// One-command demo: a private currency market on Stellar testnet, settled on real prices.
//
//   npm run demo            (from the repo root, or from scripts/)
//
// Needs Node 22 and internet. No keys, no Rust, no Stellar CLI. It:
// 1. creates six throwaway testnet accounts with Friendbot;
// 2. issues its own TUSD test token, and deploys its own mirror oracle and markets
//    contract from the WASM already on testnet (the same code hashes as
//    deployments/testnet.json, under lineAfterClosing for the markets contract);
// 3. copies the latest BRL price from Reflector on Stellar mainnet into its mirror;
// 4. opens a market on where USD/BRL goes next, with no line yet, and three players bet on
//    hidden picks;
// 5. tries to peek before betting closes, and to set the line, and shows that it can't;
// 6. after closing, has a stranger's account open every pick from the chain alone;
// 7. has the stranger set the line: Reflector's first price averaged entirely after closing;
// 8. waits for the price ten minutes after the line (about 20 minutes in all), settles, pays
//    the winners without their help, and checks every balance to the last unit.
//
// Set CURRENCY=MXN (or NGN, INR, BTC, ...) to use another currency or coin.
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { Address, Asset as ClassicAsset, Keypair, Operation, xdr } from "@stellar/stellar-sdk";
import {
  MAINNET, RESOLUTION, SEAL_MARGIN, TESTNET, UNIT,
  assetScVal, drandKey, fmtTime, invoke, loadMarketBets, loadMarkets, marketParams, openBet, setLine,
  oracleFor, pairOf, payoutOf, placeBet, rateDecimals, read, relayOnce, sealRound, submit, toRate, u32, u64,
} from "./lib.mjs";
import { deployMarkets, deployMirror, fund, onboard, short } from "./testbed.mjs";

const dep = JSON.parse(readFileSync(new URL("../deployments/testnet.json", import.meta.url), "utf8"));
const CURRENCY = process.env.CURRENCY ?? "BRL";
const PAIR = pairOf(CURRENCY);
const FEE_BPS = 200;
const WASM = (dep.lineAfterClosing ?? dep).marketsWasmHash;
const LENGTH = 2 * RESOLUTION; // from the line to the result
const START = 100n * UNIT; // what each player begins with
const tty = process.stdout.isTTY;
const bold = (s) => (tty ? `\x1b[1m${s}\x1b[0m` : s);
const dim = (s) => (tty ? `\x1b[2m${s}\x1b[0m` : s);
const txLink = (h) => `https://stellar.expert/explorer/testnet/tx/${h}`;
const run = { network: "testnet", currency: CURRENCY, startedAt: new Date().toISOString(), contracts: {}, txs: {} };

try {
  await main();
} catch (e) {
  console.error(`\nDEMO FAILED: ${e.message ?? JSON.stringify(e)}`);
  process.exitCode = 1;
}

async function main() {
  console.log(bold(`\nA private currency market on Stellar: a live demo on testnet (${PAIR})\n`));

  step("1. Six throwaway accounts from Friendbot");
  const [issuer, stranger, feeTo, ...keys] = Array.from({ length: 6 }, () => Keypair.random());
  await Promise.all([issuer, stranger, feeTo, ...keys].map(fund));
  const players = [
    { name: "Ana", key: keys[0], side: "Stronger", stake: 10n * UNIT },
    { name: "Ben", key: keys[1], side: "Weaker", stake: 40n * UNIT },
    { name: "Caro", key: keys[2], side: "Stronger", stake: 30n * UNIT },
  ];
  say(`${players.map((p) => `${p.name} ${short(p.key)}`).join(", ")}, and a stranger ${short(stranger)} who does all the chores`);

  step("2. A test dollar (TUSD), the mirror oracle and the markets contract");
  const tusd = new ClassicAsset("TUSD", issuer.publicKey());
  const token = tusd.contractId(TESTNET.passphrase);
  note("token", (await submit(TESTNET, issuer, Operation.createStellarAssetContract({ asset: tusd }), "token")).hash);
  await Promise.all([
    ...players.map((p) => onboard(p.key, tusd, issuer, "100")),
    onboard(feeTo, tusd, issuer, null), // a trustline only; an issuer can't hold its own asset
  ]);
  say(`TUSD ${token}: each player has ${tusdFmt(START)}`);

  const { value: mirror, hash: mirrorTx } = await deployMirror(stranger, dep.mirrorWasmHash, [CURRENCY]);
  note("deploy_mirror", mirrorTx);
  const { value: markets, hash: marketsTx } = await deployMarkets(issuer, WASM, {
    token, mirror, feeBps: FEE_BPS, feeTo: feeTo.publicKey(),
  });
  note("deploy_markets", marketsTx);
  Object.assign(run.contracts, { token, mirror, markets, marketsWasmHash: WASM, mirrorWasmHash: dep.mirrorWasmHash });
  say(`mirror oracle    ${mirror}`);
  say(`markets contract ${markets} ${WASM === dep.marketsWasmHash ? "" : dim("(this branch's WASM, not the live one)")}`);

  step(`3. Today's ${PAIR} rate, from Reflector on Stellar mainnet`);
  const now0 = (Date.now() / 1000) | 0;
  const relay = (since) => relayOnce({
    mirror, keypair: stranger, codes: [CURRENCY], since, records: 6,
    log: () => {},
  }).catch((e) => say(dim(`relay retry: ${e.message}`)));
  let spot;
  for (let i = 0; !spot; i++) {
    await relay(now0 - 3 * RESOLUTION);
    spot = await read(TESTNET, mirror, "lastprice", assetScVal(CURRENCY));
    if (!spot) {
      if (i >= 20) throw new Error(`mainnet Reflector has no ${CURRENCY} price from the last 15 minutes`);
      say(dim("waiting for a recent mainnet price…"));
      await sleep(30_000);
    }
  }
  say(`${PAIR} is ${rate(spot.price)} at ${fmtTime(Number(spot.timestamp))}, copied to the mirror`);

  step("4. One market, three hidden picks");
  const closeAt = ((Date.now() / 1000) | 0) + 100;
  // A price averages the five minutes up to its time, and none of them may come before closing.
  const lineAt = Math.ceil((closeAt + RESOLUTION) / RESOLUTION) * RESOLUTION;
  const settleAt = lineAt + LENGTH;
  const created = await invoke(TESTNET, markets, stranger, "create_market", marketParams({
    currency: CURRENCY, strike: 0n, lineAt, closeAt, settleAt,
    records: 1, minRecords: 1, // one period keeps the demo short; the shared markets average six
  }));
  const id = Number(created.value);
  note("create_market", created.hash);
  say(`will ${PAIR} be below or above the line at ${fmtTime(settleAt)}?`);
  say(`betting closes at ${fmtTime(closeAt)}, and the line will be the ${fmtTime(lineAt)} price: an average of the five minutes before`);
  const tooSoon = await read(TESTNET, markets, "create_market", marketParams({
    currency: CURRENCY, strike: 0n, lineAt: lineAt - RESOLUTION, closeAt, settleAt, records: 1, minRecords: 1,
  })).then(() => "", (e) => e.message);
  if (!tooSoon.includes("#102")) throw new Error(`a line that people can see coming should be refused, got: ${tooSoon || "success"}`);
  say("✓ the contract refuses a market whose line starts to form while betting is open");
  await Promise.all(players.map(async (p) => {
    const bet = await placeBet(markets, p.key, { id, closeAt }, p.side, p.stake);
    note(`bet_${p.name}`, bet.hash);
    p.bet = Number(bet.value);
  }));
  for (const p of players) say(`${p.name.padEnd(4)} bets ${tusdFmt(p.stake)} TUSD on a hidden pick`);

  step("5. Peek at the picks before betting closes");
  const [open] = await loadMarkets(markets, [id]);
  const sealed = await loadMarketBets(markets, open);
  say(`everything the chain knows: a pool of ${tusdFmt(open.pool)} TUSD, ${open.bets} bets, and seals like this one:`);
  say(dim(`${Buffer.from(sealed[0].sealed).toString("utf8").split("\n").slice(1, 3).join("").slice(0, 88)}…`));
  const round = await sealRound(closeAt);
  if (await drandKey(round)) throw new Error("the key was out before betting closed");
  say(`✓ the key that opens them is drand's signature for round ${round}; drand was asked, and it doesn't exist yet`);
  const guess = await read(TESTNET, markets, "open", u64(id), u32(sealed[0].id), xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stronger")]), xdr.ScVal.scvBytes(randomBytes(32)))
    .then(() => "", (e) => e.message);
  if (!guess.includes("#108")) throw new Error(`opening a pick early should be refused, got: ${guess || "success"}`);
  say("✓ the contract refuses to open any pick while betting is open");
  if (open.strike !== 0n) throw new Error("the market already has a line");
  const early = await read(TESTNET, markets, "set_line", u64(id)).then(() => "", (e) => e.message);
  if (!early.includes("#112")) throw new Error(`setting the line early should be refused, got: ${early || "success"}`);
  say("✓ there is no line yet, and the contract refuses to set one");

  step(`6. Betting closes at ${fmtTime(closeAt)}; a stranger opens every pick`);
  await sleep(Math.max(0, (closeAt + SEAL_MARGIN + 8) * 1000 - Date.now()));
  for (const b of sealed) {
    const { side, hash } = await openBet(markets, stranger, b);
    const p = players.find((x) => x.key.publicKey() === b.user);
    note(`open_${p.name}`, hash);
    if (side !== p.side) throw new Error(`${p.name}'s pick opened as ${side}`);
    say(`${p.name.padEnd(4)} had picked ${side.toLowerCase()} ${dim("(the contract checked it against the hash)")}`);
  }

  step(`7. The line: the ${fmtTime(lineAt)} price`);
  while (Number(await read(TESTNET, mirror, "last_timestamp")) < lineAt) {
    say(dim("waiting for the mainnet price…"));
    await sleep(Math.max(20_000, (lineAt + 40) * 1000 - Date.now()));
    await relay(lineAt - RESOLUTION);
  }
  const set = await retry(() => setLine(markets, stranger, id), "the line");
  note("set_line", set.hash);
  const line = BigInt(set.value);
  await sameAsMainnet(line, lineAt);
  say(`the stranger sets it: ${bold(rate(line))}, ${Math.round(lineAt - closeAt)} s after betting closed`);
  say(`✓ that equals mainnet Reflector's ${CURRENCY} price for ${fmtTime(lineAt)}`);

  step(`8. Waiting for the ${fmtTime(settleAt)} price`);
  const settleFrom = settleAt + 40;
  while (Number(await read(TESTNET, mirror, "last_timestamp")) < settleAt) {
    await relay(settleAt - RESOLUTION);
    const left = Math.max(0, Math.ceil((settleFrom - Date.now() / 1000) / 60));
    const last = await read(TESTNET, mirror, "lastprice", assetScVal(CURRENCY));
    say(dim(`${left ? `~${left} min left` : "waiting for the mainnet price"}; latest ${PAIR} ${rate(last.price)} at ${fmtTime(Number(last.timestamp))}`));
    await sleep(Math.max(15_000, Math.min(60_000, settleFrom * 1000 - Date.now())));
  }

  step("9. Settle on the oracle price, and pay the winners");
  const settled = await retry(() => invoke(TESTNET, markets, stranger, "settle", u64(id)), "settle");
  note("settle", settled.hash);
  const [m] = await loadMarkets(markets, [id]);
  say(`${PAIR} was ${rate(m.settlePrice)} against a line of ${rate(line)}: ${bold(m.outcome === "Void" ? "a tie, so everyone is refunded" : `${CURRENCY} is ${m.outcome.toLowerCase()}`)}`);
  if (m.strike !== line) throw new Error("the line has changed");
  await sameAsMainnet(m.settlePrice, settleAt);
  say(`✓ that equals mainnet Reflector's ${CURRENCY} price for ${fmtTime(settleAt)}`);
  for (const p of players) {
    p.owed = payoutOf(m, { stake: p.stake, pick: p.side }, FEE_BPS);
    if (p.owed === 0n) {
      const refused = await read(TESTNET, markets, "claim", u64(id), u32(p.bet)).then(() => false, () => true);
      if (!refused) throw new Error(`${p.name} lost, but a claim would succeed`);
      say(`${p.name.padEnd(4)} lost ${tusdFmt(p.stake)} TUSD; a claim is refused`);
    } else {
      const c = await invoke(TESTNET, markets, stranger, "claim", u64(id), u32(p.bet));
      note(`claim_${p.name}`, c.hash);
      say(`${p.name.padEnd(4)} is paid ${tusdFmt(c.value)} TUSD without lifting a finger`);
    }
  }

  step("10. Check every balance");
  const want = Object.fromEntries(players.map((p) => [p.name, START - p.stake + p.owed]));
  const paid = players.reduce((sum, p) => sum + p.owed, 0n);
  want.fee = m.pool - paid;
  want.contract = 0n;
  const who = { ...Object.fromEntries(players.map((p) => [p.name, p.key.publicKey()])), fee: feeTo.publicKey(), contract: markets };
  const got = {};
  for (const k of Object.keys(want)) {
    got[k] = await balance(token, who[k]);
    const ok = got[k] === want[k];
    say(`${ok ? "✓" : "✗"} ${k.padEnd(8)} ${tusdFmt(got[k]).padStart(8)} TUSD${ok ? "" : ` (expected ${tusdFmt(want[k])})`}`);
    if (!ok) throw new Error(`${k} balance is wrong`);
  }

  Object.assign(run, {
    finishedAt: new Date().toISOString(),
    market: {
      id, closeAt: fmtTime(closeAt), lineAt: fmtTime(lineAt), line: String(line), settleAt: fmtTime(settleAt),
      outcome: m.outcome, settlePrice: String(m.settlePrice),
    },
    bets: players.map((p) => ({ player: p.name, account: p.key.publicKey(), pick: p.side, stake: tusdFmt(p.stake), paid: tusdFmt(p.owed) })),
    balances: Object.fromEntries(Object.entries(got).map(([k, v]) => [k, tusdFmt(v)])),
  });
  const stamp = run.startedAt.slice(0, 19).replaceAll(":", ""); // to the second: two runs may start together
  const out = new URL(`../deployments/demo-${stamp}.json`, import.meta.url);
  writeFileSync(out, JSON.stringify(run, null, 2) + "\n");
  console.log(bold("\nDEMO PASSED.") + ` Every transaction is on testnet; hashes are in ${out.pathname}`);
  console.log(`For example, Ana's hidden bet: ${txLink(run.txs.bet_Ana)}\n`);
}

// ---------- helpers ----------

async function retry(fn, what) {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= 10) throw e;
      say(dim(`${what} not ready yet, retrying in 30 s`));
      await sleep(30_000);
    }
  }
}

/** Our copy of a price must be Reflector's own. */
async function sameAsMainnet(price, time) {
  const theirs = await read(MAINNET, oracleFor(CURRENCY), "price", assetScVal(CURRENCY), u64(time));
  if (!theirs || BigInt(theirs.price) !== price) throw new Error(`the copied price for ${fmtTime(time)} does not match mainnet Reflector`);
}

async function balance(token, who) {
  return BigInt(await read(TESTNET, token, "balance", new Address(who).toScVal()));
}

function note(name, hash) {
  run.txs[name] = hash;
}
function step(s) {
  console.log(`\n${bold(s)}`);
}
function say(s) {
  console.log(`   ${s}`);
}
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
/** An oracle price as people quote it. */
function rate(price) {
  const r = toRate(price, CURRENCY);
  return r.toFixed(rateDecimals(r));
}
function tusdFmt(n) {
  return (Number(n) / 1e7).toFixed(2);
}
