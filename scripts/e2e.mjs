// One complete currency cover on testnet, settled on real (mirrored) prices.
//
//   ISSUER_SECRET=$(stellar keys show fxdev) RELAYER_SECRET=$(stellar keys show fx-relayer) node e2e.mjs
//
// 1. A fresh seller and buyer get XLM (Friendbot), a TUSD trustline and 100 TUSD.
// 2. The buyer creates a series: "pays 10 TUSD per contract if USD/<CUR> is below
//    today's rate at settlement". Anyone may create one.
// 3. The seller offers 5 contracts at 2 TUSD premium, locking 50 TUSD.
//    The buyer buys 3, paying 6 TUSD.
// 4. The relayer keeps the mirror oracle fed. 10 minutes after settlement anyone
//    settles; then the buyer claims (if triggered) and the seller withdraws.
// Takes about 30 minutes. Writes tx hashes to deployments/e2e-<time>.json.
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import {
  Asset as ClassicAsset,
  Keypair,
  Operation,
  TransactionBuilder,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import { TESTNET, assetScVal, fmtTime, i128, invoke, read, u32, u64 } from "./lib.mjs";

const dep = JSON.parse(readFileSync(new URL("../deployments/testnet.json", import.meta.url)));
const COVER = dep.cover;
const CURRENCY = process.env.CURRENCY ?? "BRL";
const UNIT = 1_0000000n; // 1 TUSD
const PAYOUT = 10n * UNIT;
const PREMIUM = 2n * UNIT;
const RES = 300;
const SETTLE_DELAY = 600;

const issuer = Keypair.fromSecret(need("ISSUER_SECRET"));
const server = new rpc.Server(TESTNET.rpcUrl);
const evidence = { cover: COVER, currency: CURRENCY, txs: {} };
let relay;

try {
  await main();
} catch (e) {
  console.error("E2E FAILED:", e.message);
  process.exitCode = 1;
} finally {
  relay?.kill();
}

async function main() {
  // Keep the mirror oracle fed for the whole run.
  relay = spawn(process.execPath, [new URL("./relay.mjs", import.meta.url).pathname], {
    env: { ...process.env, RELAYER_SECRET: need("RELAYER_SECRET") },
    stdio: ["ignore", "ignore", "inherit"],
  });

  const seller = Keypair.random();
  const buyer = Keypair.random();
  await Promise.all([seller, buyer].map(onboard));
  log(`seller ${short(seller)} and buyer ${short(buyer)} have 100 TUSD each`);

  // Wait for a fresh mirrored price so the strike is today's rate.
  const last = await freshPrice();
  const strike = BigInt(last.price);
  const now = (Date.now() / 1000) | 0;
  const closeAt = now + 120;
  // Trading must close before the first averaged period (the contract enforces it).
  const settleAt = Math.ceil((closeAt + 2 * RES) / RES) * RES;

  // "USD/BRL below today's rate" means the oracle's USD-per-BRL price goes Above.
  const created = await invoke(TESTNET, COVER, buyer, "create_series",
    seriesParams({ strike, closeAt, settleAt }));
  const seriesId = Number(created.value);
  evidence.seriesId = seriesId;
  evidence.txs.create_series = created.hash;
  log(`series #${seriesId}: pays 10 TUSD per contract if USD/${CURRENCY} < ${rate(strike)} ` +
    `at ${fmtTime(settleAt)} (trading closes ${fmtTime(closeAt)})  tx ${created.hash}`);

  const offered = await invoke(TESTNET, COVER, seller, "offer",
    addr(seller), u64(seriesId), i128(PREMIUM), u32(5));
  const offerId = Number(offered.value);
  evidence.offerId = offerId;
  evidence.txs.offer = offered.hash;
  log(`seller offers 5 contracts at 2 TUSD, locking 50 TUSD  tx ${offered.hash}`);

  const bought = await invoke(TESTNET, COVER, buyer, "buy", addr(buyer), u64(offerId), u32(3));
  evidence.txs.buy = bought.hash;
  log(`buyer buys 3 contracts for 6 TUSD; payout if triggered: 30 TUSD  tx ${bought.hash}`);

  await waitUntil(settleAt + SETTLE_DELAY + 15, "settle");
  let outcome;
  for (let tries = 0; ; tries++) {
    try {
      const r = await invoke(TESTNET, COVER, seller, "settle", u64(seriesId));
      outcome = r.value[0];
      evidence.txs.settle = r.hash;
      break;
    } catch (e) {
      if (tries >= 20) throw e;
      log("not ready to settle yet, retrying in 30 s");
      await sleep(30_000);
    }
  }
  const s = await read(TESTNET, COVER, "series", u64(seriesId));
  evidence.outcome = outcome;
  evidence.settlePrice = String(s.settle_price);
  log(`settled ${outcome}: average USD/${CURRENCY} ${rate(BigInt(s.settle_price))} over ` +
    `${s.records_used} periods vs strike ${rate(strike)}  tx ${evidence.txs.settle}`);

  if (outcome === "Triggered") {
    const c = await invoke(TESTNET, COVER, buyer, "claim", addr(buyer), u64(offerId));
    evidence.txs.claim = c.hash;
    log(`buyer claimed ${tusd(c.value)} TUSD  tx ${c.hash}`);
  } else {
    try {
      await invoke(TESTNET, COVER, buyer, "claim", addr(buyer), u64(offerId));
      throw new Error("buyer was paid on a cover that did not trigger");
    } catch (e) {
      if (e.message.startsWith("buyer was paid")) throw e;
      log("buyer's claim refused: the cover did not trigger, as expected");
    }
  }
  const w = await invoke(TESTNET, COVER, seller, "withdraw", u64(offerId));
  evidence.txs.withdraw = w.hash;
  log(`seller withdrew ${tusd(w.value)} TUSD  tx ${w.hash}`);

  for (const [who, kp] of [["seller", seller], ["buyer", buyer]]) {
    const bal = await read(TESTNET, dep.token.contract, "balance", addr(kp));
    evidence[`${who}Balance`] = tusd(bal);
    log(`${who} balance: ${tusd(bal)} TUSD`);
  }
  const stamp = new Date().toISOString().slice(0, 16).replace(":", "");
  const out = new URL(`../deployments/e2e-${stamp}.json`, import.meta.url);
  writeFileSync(out, JSON.stringify(evidence, null, 2) + "\n");
  log(`E2E PASSED. Evidence in ${out.pathname}`);
}

// ---------- helpers ----------

function seriesParams({ strike, closeAt, settleAt }) {
  // A struct is encoded as a map whose keys must be in byte order.
  const fields = {
    currency: xdr.ScVal.scvSymbol(CURRENCY),
    strike: i128(strike),
    pays_if: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Above")]),
    payout: i128(PAYOUT),
    close_at: u64(closeAt),
    settle_at: u64(settleAt),
    twap_records: u32(3),
    min_records: u32(2),
  };
  return xdr.ScVal.scvMap(Object.keys(fields).sort().map((k) =>
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: fields[k] })));
}

async function freshPrice() {
  for (let i = 0; i < 20; i++) {
    const p = await read(TESTNET, dep.mirrorOracle, "lastprice", assetScVal(CURRENCY));
    if (p && Date.now() / 1000 - Number(p.timestamp) < 900) return p;
    log("waiting for the relayer to post a fresh price…");
    await sleep(15_000);
  }
  throw new Error(`no fresh ${CURRENCY} price in the mirror`);
}

async function onboard(kp) {
  const fb = await fetch(`https://friendbot.stellar.org?addr=${kp.publicKey()}`);
  if (!fb.ok) throw new Error(`friendbot ${fb.status}`);
  const tusdAsset = new ClassicAsset(dep.token.code, dep.token.issuer);
  // Trustline signed by the user, 100 TUSD paid by the issuer: one transaction.
  const source = await server.getAccount(kp.publicKey());
  const tx = new TransactionBuilder(source, { fee: "1000", networkPassphrase: TESTNET.passphrase })
    .addOperation(Operation.changeTrust({ asset: tusdAsset }))
    .addOperation(Operation.payment({
      source: issuer.publicKey(), destination: kp.publicKey(), asset: tusdAsset, amount: "100",
    }))
    .setTimeout(60)
    .build();
  tx.sign(kp, issuer);
  const sent = await server.sendTransaction(tx);
  const done = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (done.status !== "SUCCESS") throw new Error(`onboard ${kp.publicKey()}: ${done.status}`);
}

async function waitUntil(ts, what) {
  const ms = ts * 1000 - Date.now();
  if (ms > 0) {
    log(`waiting ${Math.ceil(ms / 60000)} min until ${fmtTime(ts)} to ${what}…`);
    await sleep(ms);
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

function log(...a) {
  console.log(fmtTime((Date.now() / 1000) | 0), ...a);
}
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
function addr(kp) {
  return xdr.ScVal.scvAddress(
    xdr.ScAddress.scAddressTypeAccount(xdr.PublicKey.publicKeyTypeEd25519(kp.rawPublicKey())));
}
function short(kp) {
  return kp.publicKey().slice(0, 6) + "…";
}
function rate(usdPerUnit) {
  return (1e14 / Number(usdPerUnit)).toFixed(6);
}
function tusd(n) {
  return (Number(n) / 1e7).toFixed(2);
}
