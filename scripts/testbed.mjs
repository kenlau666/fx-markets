// Throwaway accounts and contracts of one's own on testnet, for the demo and for measuring.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { Address, Keypair, Operation, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import {
  INCLUSION_FEE, RESOLUTION, TESTNET, UNIT, assetScVal, i128, oracleFor, rpcServer, sendAndWait, submit, u32, u64,
} from "./lib.mjs";

const server = rpcServer(TESTNET);

/** Create the account with testnet's faucet. */
export async function fund(kp) {
  for (let i = 0; ; i++) {
    const r = await fetch(`https://friendbot.stellar.org?addr=${kp.publicKey()}`).catch((e) => ({ ok: false, status: e.message }));
    if (r.ok) return;
    if (i >= 4) throw new Error(`Friendbot failed (${r.status}). Testnet may be down: try again later`);
    await new Promise((r) => setTimeout(r, 3000 * (i + 1)));
  }
}

/**
 * Trustline signed by the user and a payment from the issuer, in one transaction.
 * `amount` null means the trustline only.
 */
export async function onboard(kp, asset, issuer, amount) {
  const source = await server.getAccount(kp.publicKey());
  const b = new TransactionBuilder(source, { fee: INCLUSION_FEE, networkPassphrase: TESTNET.passphrase })
    .addOperation(Operation.changeTrust({ asset }));
  if (amount) {
    b.addOperation(Operation.payment({ source: issuer.publicKey(), destination: kp.publicKey(), asset, amount }));
  }
  const tx = b.setTimeout(60).build();
  tx.sign(kp, ...(amount ? [issuer] : []));
  await sendAndWait(server, tx, `onboard ${short(kp)}`);
}

/** A mirror oracle that `admin` writes to. Resolves to its address and the transaction's hash. */
export function deployMirror(admin, wasmHash, currencies) {
  return deploy(admin, "mirror_oracle", wasmHash, [
    new Address(admin.publicKey()).toScVal(),
    assetScVal("USD"),
    u32(14),
    u32(RESOLUTION),
    xdr.ScVal.scvVec(currencies.map(assetScVal)),
    xdr.ScVal.scvString(`Reflector on Stellar mainnet (${[...new Set(currencies.map(oracleFor))].join(", ")})`),
  ]);
}

/** `firstMarket` is the number of its first market. */
export function deployMarkets(deployer, wasmHash, { token, mirror, feeBps, feeTo, firstMarket = 0 }) {
  return deploy(deployer, "markets", wasmHash, [
    new Address(token).toScVal(),
    new Address(mirror).toScVal(),
    i128(UNIT), // smallest stake
    u32(feeBps),
    new Address(feeTo).toScVal(),
    u64(firstMarket),
  ]);
}

async function deploy(kp, name, wasmHash, constructorArgs) {
  await ensureWasm(wasmHash, name);
  const op = Operation.createCustomContract({
    address: new Address(kp.publicKey()),
    wasmHash: Buffer.from(wasmHash, "hex"),
    salt: randomBytes(32),
    constructorArgs,
  });
  return submit(TESTNET, kp, op, `deploy ${name}`);
}

/** The contract code must be on testnet. If it has expired, upload a local build. */
async function ensureWasm(hash, name) {
  const key = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(hash, "hex") }));
  if ((await server.getLedgerEntries(key)).entries.length) return;
  const file = new URL(`../target/wasm32v1-none/release/${name}.wasm`, import.meta.url);
  if (!existsSync(file)) {
    throw new Error(`the ${name} WASM (${hash.slice(0, 8)}…) is no longer on testnet. Build it with \`stellar contract build\` and run this again`);
  }
  const wasm = readFileSync(file);
  if (createHash("sha256").update(wasm).digest("hex") !== hash) {
    throw new Error(`your local ${name}.wasm differs from the deployed code hash ${hash.slice(0, 8)}…`);
  }
  const uploader = Keypair.random();
  await fund(uploader);
  await submit(TESTNET, uploader, Operation.uploadContractWasm({ wasm }), "upload");
  console.log(`   uploaded ${name}.wasm from your build`);
}

export const short = (kp) => `${kp.publicKey().slice(0, 6)}…`;
