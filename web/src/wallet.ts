// Who signs for the player. Best is their own wallet: Varial (called Freighter until October
// 2026), a browser extension that asks before it signs, and whose keys never reach this page.
// To try the app without one, there is a test account whose key is kept in this browser. That
// is fine for test money, and would not be for an account that holds real value.
import { TESTNET } from "@fx-markets/client";
import {
  WatchWalletChanges, disconnect as leave, getAddress, getNetworkDetails, isConnected, requestAccess, signTransaction,
} from "@stellar/varial-sdk";
import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import { CONNECTED_KEY } from "./Splash";

/** Signs for one account. */
export interface Wallet {
  /** Its owner approves each signature, in Varial. A test account signs by itself. */
  asks: boolean;
  publicKey: () => string;
  signTransaction: (xdr: string) => Promise<string>;
}

/** Something the player has to sort out in the wallet. The message says what. */
export class WalletError extends Error {
  constructor(readonly reason: "missing" | "network" | "declined" | "other", message: string) {
    super(message);
  }
}

const DECLINED = -4; // SEP-43's code for "the user said no"
const WATCH_MS = 3_000;
const TEST_KEY = "fx-markets.testnet-account";
/** What is remembered as connected. */
const VARIAL = "yes", TEST = "test";

const failure = ({ code, message }: { code: number; message: string }) =>
  code === DECLINED
    ? new WalletError("declined", "You said no in Varial, so nothing was sent and no money moved.")
    : new WalletError("other", `Varial says: ${message}`);

function walletFor(address: string): Wallet {
  return {
    asks: true,
    publicKey: () => address,
    signTransaction: async (xdr) => {
      await requireTestnet();
      const { signedTxXdr, signerAddress, error } = await signTransaction(xdr, { address, networkPassphrase: TESTNET.passphrase });
      if (error) throw failure(error);
      if (signerAddress && signerAddress !== address) {
        throw new WalletError("other", "Varial signed with a different account. Switch it back to the one you connected, then try again.");
      }
      return signedTxXdr;
    },
  };
}

async function requireTestnet() {
  // The SDK throws, instead of returning an error, if the wallet answers without a network.
  const details = await getNetworkDetails().catch(() => null);
  if (details?.error) throw failure(details.error);
  if (details?.networkPassphrase !== TESTNET.passphrase) {
    throw new WalletError("network", "Varial isn't on Testnet. Switch its network to Testnet, then try again.");
  }
}

/** Ask for the player's account. Varial opens to confirm it the first time. */
export async function connectWallet(): Promise<Wallet> {
  if (!(await isConnected()).isConnected) throw new WalletError("missing", "Varial isn't installed in this browser.");
  const { address, error } = await requestAccess();
  if (error) throw failure(error);
  if (!address) throw new WalletError("other", "Varial didn't share an account. Unlock it, then try again.");
  await requireTestnet();
  localStorage.setItem(CONNECTED_KEY, VARIAL);
  return walletFor(address);
}

/** This browser's test account. It stays the same one, so its bets are still there next time. */
export function testAccount(): Wallet {
  const key = savedKey() ?? Keypair.random();
  localStorage.setItem(TEST_KEY, key.secret());
  localStorage.setItem(CONNECTED_KEY, TEST);
  return {
    asks: false,
    publicKey: () => key.publicKey(),
    signTransaction: async (xdr) => {
      const tx = TransactionBuilder.fromXDR(xdr, TESTNET.passphrase);
      tx.sign(key);
      return tx.toXDR();
    },
  };
}

function savedKey(): Keypair | null {
  try {
    return Keypair.fromSecret(localStorage.getItem(TEST_KEY)!);
  } catch {
    return null; // none yet, or not a key
  }
}

/** The account in use on an earlier visit, if a wallet still lets us see it. Never opens a window. */
export async function knownWallet(): Promise<Wallet | null> {
  const known = localStorage.getItem(CONNECTED_KEY);
  if (!known) return null;
  if (known === TEST) return testAccount();
  const { address } = await getAddress();
  return address ? walletFor(address) : null;
}

/** A test account's key is kept, for the next time. */
export async function disconnectWallet(wallet: Wallet) {
  localStorage.removeItem(CONNECTED_KEY);
  if (wallet.asks) await leave(); // older versions don't know this one, which is fine: we have forgotten them
}

/** Follow the player to another account in the wallet. Returns a function that stops. */
export function watchWallet(current: string, onSwitch: (wallet: Wallet) => void): () => void {
  const watcher = new WatchWalletChanges(WATCH_MS);
  // It reports no address while the wallet is locked. That isn't a switch.
  watcher.watch(({ address }) => { if (address && address !== current) onSwitch(walletFor(address)); });
  return () => watcher.stop();
}
