// A throwaway testnet account that lives in this browser. Test money only: the key
// is in localStorage, which would not be acceptable for an account holding real value.
import {
  INCLUSION_FEE, TESTNET, address, invoke, read, rpcServer, sendAndWait,
} from "@fx-markets/client";
import { Asset, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { FAUCET, TOKEN } from "./config";
import { errorText } from "./errors";

const STORAGE_KEY = "fx-markets.testnet-account";
const server = rpcServer(TESTNET);

export function savedAccount(): Keypair | null {
  const secret = localStorage.getItem(STORAGE_KEY);
  try {
    return secret ? Keypair.fromSecret(secret) : null;
  } catch {
    return null;
  }
}

/**
 * Create the account, or finish one that was interrupted. Every step checks before
 * acting, so when the public RPC has a hiccup it is safe to go through them again.
 */
export async function setUpAccount(onStep: (step: string) => void): Promise<Keypair> {
  const keypair = savedAccount() ?? Keypair.random();
  localStorage.setItem(STORAGE_KEY, keypair.secret());
  for (let tries = 1; ; tries++) {
    try {
      await finishSetup(keypair, onStep);
      return keypair;
    } catch (e) {
      if (tries === 3) throw e;
      await new Promise((r) => setTimeout(r, 2000 * tries));
    }
  }
}

async function finishSetup(keypair: Keypair, onStep: (step: string) => void) {
  if (!(await exists(keypair))) {
    onStep("Creating a testnet account");
    const r = await fetch(`https://friendbot.stellar.org?addr=${keypair.publicKey()}`);
    if (!r.ok) throw new Error("Stellar's testnet faucet didn't answer. Try again in a minute.");
  }
  if ((await balanceOf(keypair.publicKey())) === null) {
    onStep("Letting it hold test dollars");
    await trustTestDollars(keypair);
  }
  if ((await balanceOf(keypair.publicKey())) === 0n) {
    onStep("Collecting 1,000 test dollars");
    await collectTestDollars(keypair);
  }
}

export function collectTestDollars(keypair: Keypair) {
  return invoke(TESTNET, FAUCET, keypair, "drip", address(keypair.publicKey()));
}

/** Test dollars held, or null if the account can't hold them yet. */
export async function balanceOf(account: string): Promise<bigint | null> {
  try {
    return BigInt(await read(TESTNET, TOKEN.contract, "balance", address(account)));
  } catch (e) {
    if (errorText(e).includes("Error(Contract, #13)")) return null; // no trustline
    throw e;
  }
}

async function exists(keypair: Keypair): Promise<boolean> {
  try {
    await server.getAccount(keypair.publicKey());
    return true;
  } catch (e) {
    if (/not found/i.test(errorText(e))) return false;
    throw e;
  }
}

async function trustTestDollars(keypair: Keypair) {
  const source = await server.getAccount(keypair.publicKey());
  const tx = new TransactionBuilder(source, { fee: INCLUSION_FEE, networkPassphrase: TESTNET.passphrase })
    .addOperation(Operation.changeTrust({ asset: new Asset(TOKEN.code, TOKEN.issuer) }))
    .setTimeout(60)
    .build();
  tx.sign(keypair);
  await sendAndWait(server, tx, "trustline");
}
