// One-command demo: currency cover on Stellar testnet, settled on real prices.
//
//   npm run demo            (from the repo root, or from scripts/)
//
// Needs Node 22 and internet. No keys, no Rust, no Stellar CLI. It:
// 1. creates five throwaway testnet accounts with Friendbot (issuer, relayer,
//    seller, buyer, fee receiver);
// 2. issues its own TUSD test token, and deploys its own mirror oracle and cover
//    contract from the WASM already on testnet (the same code hashes as
//    deployments/testnet.json);
// 3. copies the latest BRL price from Reflector on Stellar mainnet into its mirror;
// 4. runs two series on USD/BRL around today's rate, one likely to pay and one
//    likely not; the seller locks the payouts, the buyer pays premiums;
// 5. waits for settlement on real prices (about 15 minutes), settles, pays out,
//    and checks every balance to the last unit.
//
// Set CURRENCY=MXN (or NGN, INR, ...) to use another currency.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  Address,
  Asset as ClassicAsset,
  Keypair,
  Operation,
  TransactionBuilder,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import { MAINNET, TESTNET, assetScVal, fmtTime, i128, invoke, read, relayOnce, submit, u32, u64 } from "./lib.mjs";

const dep = JSON.parse(readFileSync(new URL("../deployments/testnet.json", import.meta.url)));
const CURRENCY = process.env.CURRENCY ?? "BRL";
const RES = 300;
const SETTLE_DELAY = 600;
const FEE_BPS = 100n;
const UNIT = 1_0000000n; // 1 TUSD
const PAYOUT = 10n * UNIT;
const BOUGHT = 5n; // contracts the buyer takes in each series
const OFFERED = 10; // contracts the seller offers in each series
const server = new rpc.Server(TESTNET.rpcUrl);
const tty = process.stdout.isTTY;
const bold = (s) => (tty ? `\x1b[1m${s}\x1b[0m` : s);
const dim = (s) => (tty ? `\x1b[2m${s}\x1b[0m` : s);
const txLink = (h) => `https://stellar.expert/explorer/testnet/tx/${h}`;
const run = { network: "testnet", currency: CURRENCY, startedAt: new Date().toISOString(), contracts: {}, txs: {} };

try {
  await main();
} catch (e) {
  console.error(`\nDEMO FAILED: ${e.message}`);
  process.exitCode = 1;
}

async function main() {
  console.log(bold(`\nCurrency cover on Stellar: a live demo on testnet (USD/${CURRENCY})\n`));

  step("1. Five throwaway accounts from Friendbot");
  const [issuer, relayer, seller, buyer, feeTo] = [0, 1, 2, 3, 4].map(() => Keypair.random());
  await Promise.all([issuer, relayer, seller, buyer, feeTo].map(fund));
  say(`issuer ${short(issuer)}, relayer ${short(relayer)}, seller ${short(seller)}, buyer ${short(buyer)}, fee receiver ${short(feeTo)}`);

  step("2. A test dollar (TUSD), the mirror oracle and the cover contract");
  const tusd = new ClassicAsset("TUSD", issuer.publicKey());
  const token = tusd.contractId(TESTNET.passphrase);
  note("token", (await submit(TESTNET, issuer, Operation.createStellarAssetContract({ asset: tusd }), "token")).hash);
  await Promise.all([
    onboard(seller, tusd, issuer, "1000"),
    onboard(buyer, tusd, issuer, "100"),
    onboard(feeTo, tusd, issuer, null), // a trustline only; an issuer can't hold its own asset
  ]);
  say(`TUSD ${token}: seller has 1000, buyer has 100`);

  await ensureWasm(dep.mirrorWasmHash, "mirror_oracle");
  await ensureWasm(dep.coverWasmHash, "cover");
  const mirror = await deploy(relayer, dep.mirrorWasmHash, [
    new Address(relayer.publicKey()).toScVal(),
    assetScVal("USD"),
    u32(14),
    u32(RES),
    xdr.ScVal.scvVec([assetScVal(CURRENCY)]),
    xdr.ScVal.scvString(`Reflector FX on Stellar mainnet (${MAINNET.oracle})`),
  ], "mirror");
  const cover = await deploy(issuer, dep.coverWasmHash, [
    new Address(token).toScVal(),
    new Address(mirror).toScVal(),
    u32(Number(FEE_BPS)),
    new Address(feeTo.publicKey()).toScVal(),
  ], "cover");
  Object.assign(run.contracts, { token, mirror, cover, coverWasmHash: dep.coverWasmHash, mirrorWasmHash: dep.mirrorWasmHash });
  say(`mirror oracle ${mirror}`);
  say(`cover contract ${cover} ${dim("(same WASM as the shared deployment)")}`);

  step(`3. Today's USD/${CURRENCY} rate, from Reflector on Stellar mainnet`);
  const now0 = (Date.now() / 1000) | 0;
  const relay = (since) => relayOnce({
    mirror, keypair: relayer, codes: [CURRENCY], since, records: 6,
    log: () => {}, warn: (m) => say(dim(`mainnet read retry: ${m.trim()}`)),
  });
  let spot;
  for (let i = 0; !spot; i++) {
    await relay(now0 - 3 * RES);
    spot = await read(TESTNET, mirror, "lastprice", assetScVal(CURRENCY));
    if (!spot) {
      if (i >= 20) throw new Error(`mainnet Reflector has no ${CURRENCY} price from the last 15 minutes`);
      say(dim("waiting for a recent mainnet price…"));
      await sleep(30_000);
    }
  }
  const p = BigInt(spot.price); // USD per 1 unit of the currency, 14 decimals
  say(`1 USD = ${rate(p)} ${CURRENCY} at ${fmtTime(Number(spot.timestamp))}, copied to the mirror`);

  step("4. Two series, an offer on each, and the buyer's cover");
  const nowTs = (Date.now() / 1000) | 0;
  const closeAt = nowTs + 90;
  const settleAt = Math.ceil(closeAt / RES) * RES; // one 5-minute period, after trading closes
  // "USD/CUR below R" pays when the oracle's USD-per-CUR price is above 1/R.
  const series = [
    { name: "A", label: "rate stays below +0.1%", strike: (p * 1000n) / 1001n, premium: 6n * UNIT },
    { name: "B", label: "rate falls more than 0.1%", strike: (p * 1000n) / 999n, premium: 1n * UNIT },
  ];
  for (const s of series) {
    const r = await invoke(TESTNET, cover, buyer, "create_series", seriesParams(s.strike, closeAt, settleAt));
    s.id = Number(r.value);
    note(`create_series_${s.name}`, r.hash);
    say(`series ${s.name}: pays 10 TUSD per contract if USD/${CURRENCY} < ${rate(s.strike)} at ${fmtTime(settleAt)} ${dim(`(${s.label})`)}`);
  }
  for (const s of series) {
    const o = await invoke(TESTNET, cover, seller, "offer", addr(seller), u64(s.id), i128(s.premium), u32(OFFERED));
    s.offer = Number(o.value);
    note(`offer_${s.name}`, o.hash);
    say(`seller offers ${OFFERED} contracts of ${s.name} at ${tusdFmt(s.premium)} TUSD and locks ${OFFERED * 10} TUSD`);
  }
  for (const s of series) {
    note(`buy_${s.name}`, (await invoke(TESTNET, cover, buyer, "buy", addr(buyer), u64(s.offer), u32(Number(BOUGHT)))).hash);
    say(`buyer buys ${BOUGHT} of ${s.name} for ${tusdFmt(s.premium * BOUGHT)} TUSD; if it pays: ${tusdFmt(PAYOUT * BOUGHT)} TUSD`);
  }
  say(`trading closes ${fmtTime(closeAt)}. The contract now holds ${tusdFmt(await balance(token, cover))} TUSD (collateral + premiums)`);

  step(`5. Waiting for the ${fmtTime(settleAt)} price, plus the 10-minute settlement delay`);
  const settleFrom = settleAt + SETTLE_DELAY + 5;
  while (Date.now() / 1000 < settleFrom || Number(await read(TESTNET, mirror, "last_timestamp")) < settleAt) {
    await relay(settleAt - RES).catch((e) => say(dim(`relay retry: ${e.message}`)));
    const left = Math.max(0, Math.ceil((settleFrom - Date.now() / 1000) / 60));
    const last = await read(TESTNET, mirror, "lastprice", assetScVal(CURRENCY));
    say(dim(`${left ? `~${left} min left` : "waiting for the mainnet price"}; latest USD/${CURRENCY} ${rate(BigInt(last.price))} at ${fmtTime(Number(last.timestamp))}`));
    await sleep(60_000);
  }

  step("6. Settle on the oracle price, then pay out");
  const mainnetPrice = await read(MAINNET, MAINNET.oracle, "price", assetScVal(CURRENCY), u64(settleAt));
  for (const s of series) {
    const r = await retry(() => invoke(TESTNET, cover, relayer, "settle", u64(s.id)), "settle");
    s.outcome = r.value[0];
    note(`settle_${s.name}`, r.hash);
    const info = await read(TESTNET, cover, "series", u64(s.id));
    s.settlePrice = BigInt(info.settle_price);
    say(`series ${s.name}: USD/${CURRENCY} was ${rate(s.settlePrice)} vs ${rate(s.strike)} → ${bold(s.outcome)}`);
  }
  if (mainnetPrice && BigInt(mainnetPrice.price) === series[0].settlePrice) {
    say(`✓ the settlement price equals mainnet Reflector's ${CURRENCY} price for ${fmtTime(settleAt)}`);
  } else {
    throw new Error("the mirrored settlement price does not match mainnet Reflector");
  }

  for (const s of series) {
    if (s.outcome === "Triggered") {
      const c = await invoke(TESTNET, cover, relayer, "claim", addr(buyer), u64(s.offer));
      note(`claim_${s.name}`, c.hash);
      say(`buyer is paid ${tusdFmt(c.value)} TUSD from series ${s.name} ${dim("(anyone can trigger this; the money only goes to the buyer)")}`);
    } else if (s.outcome === "NotTriggered") {
      const refused = await read(TESTNET, cover, "claim", addr(buyer), u64(s.offer)).then(() => false, () => true);
      if (!refused) throw new Error(`series ${s.name} did not pay, but a claim would succeed`);
      say(`series ${s.name} did not pay: a claim is refused, the seller keeps the premium`);
    }
    const w = await invoke(TESTNET, cover, relayer, "withdraw", u64(s.offer));
    note(`withdraw_${s.name}`, w.hash);
    say(`seller withdraws ${tusdFmt(w.value)} TUSD from series ${s.name}`);
  }

  step("7. Check every balance");
  let buyerWant = 100n * UNIT;
  let sellerWant = 1000n * UNIT;
  let feeWant = 0n;
  for (const s of series) {
    const premiums = s.premium * BOUGHT;
    const fee = (premiums * FEE_BPS) / 10_000n;
    if (s.outcome === "Void") continue; // everyone gets their money back
    buyerWant -= premiums;
    sellerWant += premiums - fee;
    feeWant += fee;
    if (s.outcome === "Triggered") {
      buyerWant += PAYOUT * BOUGHT;
      sellerWant -= PAYOUT * BOUGHT;
    }
  }
  const got = {
    buyer: await balance(token, buyer.publicKey()),
    seller: await balance(token, seller.publicKey()),
    fee: await balance(token, feeTo.publicKey()),
    contract: await balance(token, cover),
  };
  const want = { buyer: buyerWant, seller: sellerWant, fee: feeWant, contract: 0n };
  for (const k of Object.keys(want)) {
    const ok = got[k] === want[k];
    say(`${ok ? "✓" : "✗"} ${k.padEnd(8)} ${tusdFmt(got[k]).padStart(8)} TUSD${ok ? "" : ` (expected ${tusdFmt(want[k])})`}`);
    if (!ok) throw new Error(`${k} balance is wrong`);
  }

  Object.assign(run, {
    finishedAt: new Date().toISOString(),
    settleAt: fmtTime(settleAt),
    series: series.map((s) => ({
      name: s.name, id: s.id, offer: s.offer, strike: String(s.strike), premium: String(s.premium),
      outcome: s.outcome, settlePrice: String(s.settlePrice),
    })),
    balances: Object.fromEntries(Object.entries(got).map(([k, v]) => [k, tusdFmt(v)])),
  });
  const stamp = run.startedAt.slice(0, 16).replace(":", "");
  const out = new URL(`../deployments/demo-${stamp}.json`, import.meta.url);
  writeFileSync(out, JSON.stringify(run, null, 2) + "\n");
  console.log(bold("\nDEMO PASSED.") + ` Every transaction is on testnet; hashes are in ${out.pathname}`);
  console.log(`For example: ${txLink(run.txs.settle_A)}\n`);
}

// ---------- helpers ----------

function seriesParams(strike, closeAt, settleAt) {
  // A struct is encoded as a map whose keys must be in byte order.
  const fields = {
    currency: xdr.ScVal.scvSymbol(CURRENCY),
    strike: i128(strike),
    pays_if: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Above")]),
    payout: i128(PAYOUT),
    close_at: u64(closeAt),
    settle_at: u64(settleAt),
    twap_records: u32(1), // one period keeps the demo short; real series average more
    min_records: u32(1),
  };
  return xdr.ScVal.scvMap(Object.keys(fields).sort().map((k) =>
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: fields[k] })));
}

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
function addr(kp) {
  return new Address(kp.publicKey()).toScVal();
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
