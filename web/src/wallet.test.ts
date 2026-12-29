import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { TESTNET } from "@fx-markets/client";
import { Account, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { close, fakeVarial, load } from "./testing/page.ts";

const { connectWallet, disconnectWallet, knownWallet, testAccount } = await load<typeof import("./wallet")>("wallet.ts");
after(close);
beforeEach(() => localStorage.clear());

const ME = "GAY4NXP5K2KCK6J55IL63ARL5UREAQUD7N3L2WZFIMSAL7DMI5YY2GX3";
const OTHER = "GD75WFOLLDLG7MVUXAJGEEY2NKYAFGBQGMKBDCDIKDUZEFL3R2YBXEP7";
const MAINNET = "Public Global Stellar Network ; September 2015";

/** A wallet that is happy with everything, until a test says otherwise. */
function varial(more: { network?: string; signer?: string; says?: object } = {}) {
  const state = { network: TESTNET.passphrase as string, signer: ME, says: null as object | null, ...more };
  const signed: Record<string, unknown>[] = [];
  const asked = fakeVarial((m) => {
    if (m.type === "SUBMIT_TRANSACTION") {
      signed.push(m);
      return state.says ?? { signedTransaction: "signed", signerAddress: state.signer };
    }
    if (m.type === "REQUEST_NETWORK_DETAILS") return { networkDetails: { networkPassphrase: state.network } };
    return { isConnected: true, publicKey: ME };
  });
  return { state, signed, asked };
}
const because = (reason: string) => (e: any) => e.reason === reason;

test("a wallet connects, signs for its own account on testnet, and is known on the next visit", async () => {
  const { signed } = varial();
  assert.equal(await knownWallet(), null);
  const wallet = await connectWallet();
  assert.equal(wallet.publicKey(), ME);
  assert.equal(await wallet.signTransaction("unsigned"), "signed");
  assert.equal(signed[0].transactionXdr, "unsigned");
  assert.equal(signed[0].accountToSign, ME);
  assert.equal(signed[0].networkPassphrase, TESTNET.passphrase);
  assert.equal((await knownWallet())?.publicKey(), ME);
  await disconnectWallet(wallet);
  assert.equal(await knownWallet(), null);
});

test("a wallet on another network can't connect, and is not remembered", async () => {
  varial({ network: MAINNET });
  await assert.rejects(connectWallet(), because("network"));
  assert.equal(await knownWallet(), null);
});

test("a wallet that has left testnet since it connected is never asked to sign", async () => {
  const { state, signed } = varial();
  const wallet = await connectWallet();
  state.network = MAINNET;
  await assert.rejects(wallet.signTransaction("unsigned"), because("network"));
  assert.equal(signed.length, 0);
});

test("a refusal is told apart from a failure, and another account's signature is not used", async () => {
  const { state } = varial();
  const wallet = await connectWallet();
  state.says = { apiError: { code: -4, message: "The user rejected this request." } };
  await assert.rejects(wallet.signTransaction("unsigned"), because("declined"));
  state.says = { apiError: { code: -1, message: "The wallet is locked." } };
  await assert.rejects(wallet.signTransaction("unsigned"), /The wallet is locked/);
  state.says = null;
  state.signer = OTHER;
  await assert.rejects(wallet.signTransaction("unsigned"), /different account/);
});

test("a test account signs without a wallet, and is the same one after leaving and coming back", async () => {
  const asked = fakeVarial(() => ({ isConnected: true, publicKey: ME }));
  const mine = testAccount();
  assert.equal(mine.asks, false);
  const tx = new TransactionBuilder(new Account(mine.publicKey(), "1"), { fee: "100", networkPassphrase: TESTNET.passphrase })
    .addOperation(Operation.bumpSequence({ bumpTo: "5" })).setTimeout(30).build();
  const signed = TransactionBuilder.fromXDR(await mine.signTransaction(tx.toXDR()), TESTNET.passphrase);
  assert.ok(Keypair.fromPublicKey(mine.publicKey()).verify(tx.hash(), signed.signatures[0].signature.value));
  assert.equal((await knownWallet())?.publicKey(), mine.publicKey());
  await disconnectWallet(mine);
  assert.equal(await knownWallet(), null);
  assert.equal(testAccount().publicKey(), mine.publicKey());
  assert.deepEqual(asked, []);
});

test("a wallet connected after a test account is the one that comes back", async () => {
  testAccount();
  varial();
  await connectWallet();
  assert.equal((await knownWallet())?.publicKey(), ME);
});
