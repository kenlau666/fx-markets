// One-command demo: a private currency market on Stellar testnet, settled on real prices.
//
//   npm run demo            (from the repo root, or from scripts/)
//
// Needs Node 22 and internet. No keys, no Rust, no Stellar CLI. It:
// 1. creates six throwaway testnet accounts with Friendbot;
// 2. issues its own TUSD test token, and deploys its own mirror oracle and markets
//    contract from the WASM already on testnet (the same code hashes as
//    deployments/testnet.json);
// 3. copies the latest BRL price from Reflector on Stellar mainnet into its mirror;
// 4. opens a market on USD/BRL, and three players bet on hidden picks;
// 5. tries to peek before betting closes, and shows that it can't;
// 6. after closing, has a stranger's account open every pick from the chain alone;
// 7. waits for settlement on a real price (about 15 minutes in all), pays the winners
//    without their help, and checks every balance to the last unit.
//
// Set CURRENCY=MXN (or NGN, INR, ...) to use another currency.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Address, Asset as ClassicAsset, Keypair, Operation, TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";
import {
  MAINNET, RESOLUTION, SEAL_MARGIN, SETTLE_DELAY, TESTNET, UNIT,
  assetScVal, drandKey, fmtTime, i128, invoke, loadMarketBets, loadMarkets, marketParams, openBet,
  payoutOf, placeBet, read, relayOnce, sealRound, submit, u32, u64,
} from "./lib.mjs";

const dep = JSON.parse(readFileSync(new URL("../deployments/testnet.json", import.meta.url), "utf8"));
const CURRENCY = process.env.CURRENCY ?? "BRL";
const FEE_BPS = 200;
const START = 100n * UNIT; // what each player begins with
const server = new rpc.Server(TESTNET.rpcUrl);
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
  console.log(bold(`\nA private currency market on Stellar: a live demo on testnet (USD/${CURRENCY})\n`));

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

  await ensureWasm(dep.mirrorWasmHash, "mirror_oracle");
  await ensureWasm(dep.marketsWasmHash, "markets");
  const mirror = await deploy(stranger, dep.mirrorWasmHash, [
    new Address(stranger.publicKey()).toScVal(),
    assetScVal("USD"),
    u32(14),
    u32(RESOLUTION),
    xdr.ScVal.scvVec([assetScVal(CURRENCY)]),
    xdr.ScVal.scvString(`Reflector FX on Stellar mainnet (${MAINNET.oracle})`),
  ], "mirror");
  const markets = await deploy(issuer, dep.marketsWasmHash, [
    new Address(token).toScVal(),
    new Address(mirror).toScVal(),
    i128(UNIT), // smallest stake
    u32(FEE_BPS),
    new Address(feeTo.publicKey()).toScVal(),
  ], "markets");
  Object.assign(run.contracts, { token, mirror, markets, marketsWasmHash: dep.marketsWasmHash, mirrorWasmHash: dep.mirrorWasmHash });
  say(`mirror oracle    ${mirror}`);
  say(`markets contract ${markets} ${dim("(same WASM as the shared deployment)")}`);

  step(`3. Today's USD/${CURRENCY} rate, from Reflector on Stellar mainnet`);
  const now0 = (Date.now() / 1000) | 0;
  const relay = (since) => relayOnce({
    mirror, keypair: stranger, codes: [CURRENCY], since, records: 6,
    log: () => {}, warn: (m) => say(dim(`mainnet read retry: ${m.trim()}`)),
  });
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
  say(`1 USD = ${rate(spot.price)} ${CURRENCY} at ${fmtTime(Number(spot.timestamp))}, copied to the mirror`);

  step("4. One market, three hidden picks");
  const closeAt = ((Date.now() / 1000) | 0) + 100;
  const settleAt = Math.ceil(closeAt / RESOLUTION) * RESOLUTION;
  // A hair off today's price, so that a price that doesn't move is not a tie.
  const strike = (BigInt(spot.price) * 9999n) / 10_000n;
  const created = await invoke(TESTNET, markets, stranger, "create_market", marketParams({
    currency: CURRENCY, strike, closeAt, settleAt,
    records: 1, minRecords: 1, // one period keeps the demo short; the shared markets average six
  }));
  const id = Number(created.value);
  note("create_market", created.hash);
  say(`will USD/${CURRENCY} be below or above ${rate(strike)} at ${fmtTime(settleAt)}?`);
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

  step(`6. Betting closes at ${fmtTime(closeAt)}; a stranger opens every pick`);
  await sleep(Math.max(0, (closeAt + SEAL_MARGIN + 8) * 1000 - Date.now()));
  for (const b of sealed) {
    const { side, hash } = await openBet(markets, stranger, b);
    const p = players.find((x) => x.key.publicKey() === b.user);
    note(`open_${p.name}`, hash);
    if (side !== p.side) throw new Error(`${p.name}'s pick opened as ${side}`);
    say(`${p.name.padEnd(4)} had picked ${side.toLowerCase()} ${dim("(the contract checked it against the hash)")}`);
  }

  step(`7. Waiting for the ${fmtTime(settleAt)} price, plus the 10-minute settlement delay`);
  const settleFrom = settleAt + SETTLE_DELAY + 5;
  while (Date.now() / 1000 < settleFrom || Number(await read(TESTNET, mirror, "last_timestamp")) < settleAt) {
    await relay(settleAt - RESOLUTION).catch((e) => say(dim(`relay retry: ${e.message}`)));
    const left = Math.max(0, Math.ceil((settleFrom - Date.now() / 1000) / 60));
    const last = await read(TESTNET, mirror, "lastprice", assetScVal(CURRENCY));
    say(dim(`${left ? `~${left} min left` : "waiting for the mainnet price"}; latest USD/${CURRENCY} ${rate(last.price)} at ${fmtTime(Number(last.timestamp))}`));
    await sleep(60_000);
  }

  step("8. Settle on the oracle price, and pay the winners");
  const settled = await retry(() => invoke(TESTNET, markets, stranger, "settle", u64(id)), "settle");
  note("settle", settled.hash);
  const [m] = await loadMarkets(markets, [id]);
  say(`USD/${CURRENCY} was ${rate(m.settlePrice)} against ${rate(strike)}: ${bold(m.outcome === "Void" ? "a tie, so everyone is refunded" : `the currency is ${m.outcome.toLowerCase()}`)}`);
  const mainnetPrice = await read(MAINNET, MAINNET.oracle, "price", assetScVal(CURRENCY), u64(settleAt));
  if (!mainnetPrice || BigInt(mainnetPrice.price) !== m.settlePrice) {
    throw new Error("the mirrored settlement price does not match mainnet Reflector");
  }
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

  step("9. Check every balance");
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
      id, strike: String(strike), closeAt: fmtTime(closeAt), settleAt: fmtTime(settleAt),
      outcome: m.outcome, settlePrice: String(m.settlePrice),
    },
    bets: players.map((p) => ({ player: p.name, account: p.key.publicKey(), pick: p.side, stake: tusdFmt(p.stake), paid: tusdFmt(p.owed) })),
    balances: Object.fromEntries(Object.entries(got).map(([k, v]) => [k, tusdFmt(v)])),
  });
  const stamp = run.startedAt.slice(0, 16).replace(":", "");
  const out = new URL(`../deployments/demo-${stamp}.json`, import.meta.url);
  writeFileSync(out, JSON.stringify(run, null, 2) + "\n");
  console.log(bold("\nDEMO PASSED.") + ` Every transaction is on testnet; hashes are in ${out.pathname}`);
  console.log(`For example, Ana's hidden bet: ${txLink(run.txs.bet_Ana)}\n`);
}

// ---------- helpers ----------

async function fund(kp) {
  for (let i = 0; ; i++) {
    const r = await fetch(`https://friendbot.stellar.org?addr=${kp.publicKey()}`).catch((e) => ({ ok: false, status: e.message }));
    if (r.ok) return;
    if (i >= 4) throw new Error(`Friendbot failed (${r.status}). Testnet may be down: try again later`);
    await sleep(3000 * (i + 1));
  }
}

/** Trustline signed by the user and a payment from the issuer, in one transaction. */
async function onboard(kp, asset, issuer, amount) {
  const source = await server.getAccount(kp.publicKey());
  const b = new TransactionBuilder(source, { fee: "1000", networkPassphrase: TESTNET.passphrase })
    .addOperation(Operation.changeTrust({ asset }));
  if (amount) {
    b.addOperation(Operation.payment({ source: issuer.publicKey(), destination: kp.publicKey(), asset, amount }));
  }
  const tx = b.setTimeout(60).build();
  tx.sign(kp, ...(amount ? [issuer] : []));
  const sent = await server.sendTransaction(tx);
  const done = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (done.status !== "SUCCESS") throw new Error(`onboard ${short(kp)}: ${done.status}`);
}

/** The contract code must be on testnet. If it has expired, upload a local build. */
async function ensureWasm(hash, name) {
  const key = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(hash, "hex") }));
  if ((await server.getLedgerEntries(key)).entries.length) return;
  const file = new URL(`../target/wasm32v1-none/release/${name}.wasm`, import.meta.url);
  if (!existsSync(file)) {
    throw new Error(`the ${name} WASM (${hash.slice(0, 8)}…) is no longer on testnet. Build it with \`stellar contract build\` and run the demo again`);
  }
  const wasm = readFileSync(file);
  if (createHash("sha256").update(wasm).digest("hex") !== hash) {
    throw new Error(`your local ${name}.wasm differs from the deployed code hash ${hash.slice(0, 8)}…`);
  }
  await submit(TESTNET, await fundedUploader(), Operation.uploadContractWasm({ wasm }), "upload");
  say(`uploaded ${name}.wasm from your build`);
}

let uploader;
async function fundedUploader() {
  if (!uploader) {
    uploader = Keypair.random();
    await fund(uploader);
  }
  return uploader;
}

async function deploy(kp, wasmHash, constructorArgs, name) {
  const op = Operation.createCustomContract({
    address: new Address(kp.publicKey()),
    wasmHash: Buffer.from(wasmHash, "hex"),
    salt: randomBytes(32),
    constructorArgs,
  });
  const r = await submit(TESTNET, kp, op, `deploy ${name}`);
  note(`deploy_${name}`, r.hash);
  return r.value;
}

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
function short(kp) {
  return kp.publicKey().slice(0, 6) + "…";
}
/** Oracle price (USD per unit, 14 decimals) as "units per USD". */
function rate(usdPerUnit) {
  return (1e14 / Number(usdPerUnit)).toFixed(4);
}
function tusdFmt(n) {
  return (Number(n) / 1e7).toFixed(2);
}
