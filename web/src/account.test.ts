// A new account is made ready to bet: fees, a trustline for test dollars, then the dollars.
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { TESTNET, UNIT } from "@fx-markets/client";
import { Account, Keypair, type Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import { close, load, standIns } from "./testing/page.ts";
import type { Wallet } from "./wallet.ts";

const kp = Keypair.random(), ME = kp.publicKey();
/** The network, as far as this goes. `held` is null without a trustline. */
const chain = { exists: false, held: null as bigint | null };
let did: string[] = [];
let trusted: Transaction[] = [];

standIns.rpcServer = () => ({
  getAccount: async (id: string) => {
    if (!chain.exists) throw new Error(`Account not found: ${id}`);
    return new Account(id, "1");
  },
});
standIns.read = async () => {
  if (chain.held === null) throw new Error("HostError: Error(Contract, #13)");
  return chain.held;
};
standIns.sendAndWait = async (_server, tx: Transaction) => { did.push("trustline"); trusted.push(tx); chain.held = 0n; };
standIns.invoke = async (_network, contract, _wallet, method) => {
  assert.ok(chain.held !== null, "test dollars would bounce off an account without a trustline");
  did.push(`${method} ${contract}`);
  chain.held = 1000n * UNIT;
  return { hash: "ab" };
};

const { fund } = await load<typeof import("./account")>("account.ts");
const { FAUCET, TOKEN } = await load<typeof import("./config")>("config.ts");
const friendbot = globalThis.fetch;
globalThis.fetch = (async (url: string) => {
  did.push(new URL(url).host);
  assert.equal(new URL(url).searchParams.get("addr"), ME);
  chain.exists = true;
  return { ok: true };
}) as unknown as typeof fetch;
after(async () => { globalThis.fetch = friendbot; await close(); });
beforeEach(() => { Object.assign(chain, { exists: false, held: null }); did = []; trusted = []; });

const wallet: Wallet = {
  asks: false, publicKey: () => ME,
  signTransaction: async (xdr) => {
    const tx = TransactionBuilder.fromXDR(xdr, TESTNET.passphrase);
    tx.sign(kp);
    return tx.toXDR();
  },
};

test("a new account gets fees, a trustline for our test dollars, and then the dollars", async () => {
  await fund(wallet, () => {});
  assert.deepEqual(did, ["friendbot.stellar.org", "trustline", `drip ${FAUCET}`]);
  const [op, ...more] = trusted[0].operations as any[];
  assert.equal(more.length, 0);
  assert.equal(op.type, "changeTrust");
  assert.equal(op.line.code, TOKEN.code);
  assert.equal(op.line.issuer, TOKEN.issuer);
  assert.equal(trusted[0].source, ME);
  assert.ok(trusted[0].signatures.length > 0);
});

test("only what is missing is done again", async () => {
  Object.assign(chain, { exists: true, held: 0n });
  await fund(wallet, () => {});
  assert.deepEqual(did, [`drip ${FAUCET}`]);
  did = [];
  await fund(wallet, () => {});
  assert.deepEqual(did, []);
});
