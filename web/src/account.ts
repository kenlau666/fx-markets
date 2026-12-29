// Getting an account ready to bet: test XLM for network fees, and test dollars to stake.
import { INCLUSION_FEE, TESTNET, WALLET_TX_SECONDS, address, invoke, read, rpcServer, sendAndWait, signedBy } from "@fx-markets/client";
import { Asset, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { FAUCET, TOKEN } from "./config";
import { errorText } from "./errors";
import { type Wallet, WalletError } from "./wallet";

const TRIES = 3;
const server = rpcServer(TESTNET);

/**
 * Give the account what it lacks. In a wallet, its owner approves each step. Every step checks
 * before acting, so when the public RPC has a hiccup it is safe to go through them again.
 */
export async function fund(wallet: Wallet, onStep: (step: string) => void) {
  for (let tries = 1; ; tries++) {
    try {
      return await fundOnce(wallet, onStep);
    } catch (e) {
      if (e instanceof WalletError || tries === TRIES) throw e;
      await new Promise((r) => setTimeout(r, 2000 * tries));
    }
  }
}

async function fundOnce(wallet: Wallet, onStep: (step: string) => void) {
  const id = wallet.publicKey();
  if (!(await exists(id))) {
    onStep("Getting test XLM for network fees");
    const r = await fetch(`https://friendbot.stellar.org?addr=${id}`);
    if (!r.ok) throw new Error("Stellar's testnet faucet didn't answer. Try again in a minute.");
  }
  const held = await balanceOf(id);
  if (held === null) {
    onStep(wallet.asks ? "Approve 1 of 2 in Varial, to let your account hold test dollars" : "Letting your test account hold test dollars");
    await trustTestDollars(wallet);
  }
  if (!held) {
    onStep(wallet.asks ? `Approve ${held === null ? "2 of 2 " : ""}in Varial, to collect 1,000 test dollars` : "Collecting 1,000 test dollars");
    await collectTestDollars(wallet);
  }
}

export function collectTestDollars(wallet: Wallet) {
  return invoke(TESTNET, FAUCET, wallet, "drip", address(wallet.publicKey()));
}

/** Test dollars held, or null if the account can't hold them yet. */
export async function balanceOf(account: string): Promise<bigint | null> {
  try {
    return BigInt(await read(TESTNET, TOKEN.contract, "balance", address(account)));
  } catch (e) {
    if (errorText(e).includes("Error(Contract, #13)")) return null; // no trustline, or not on testnet at all
    throw e;
  }
}

async function exists(id: string): Promise<boolean> {
  try {
    await server.getAccount(id);
    return true;
  } catch (e) {
    if (/not found/i.test(errorText(e))) return false;
    throw e;
  }
}

async function trustTestDollars(wallet: Wallet) {
  const source = await server.getAccount(wallet.publicKey());
  const tx = new TransactionBuilder(source, { fee: INCLUSION_FEE, networkPassphrase: TESTNET.passphrase })
    .addOperation(Operation.changeTrust({ asset: new Asset(TOKEN.code, TOKEN.issuer) }))
    .setTimeout(WALLET_TX_SECONDS)
    .build();
  await sendAndWait(server, await signedBy(TESTNET, tx, wallet), "trustline");
}
