// The player's own wallet: Varial (called Freighter until October 2026), a browser extension.
// It asks before it signs anything, and its keys never reach this page.
import { TESTNET } from "@fx-markets/client";
import {
  WatchWalletChanges, disconnect as leave, getAddress, getNetworkDetails, isConnected, requestAccess, signTransaction,
} from "@stellar/varial-sdk";
import { CONNECTED_KEY } from "./Splash";

/** Signs for one account, by asking its owner. */
export interface Wallet {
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

const failure = ({ code, message }: { code: number; message: string }) =>
  code === DECLINED
    ? new WalletError("declined", "You said no in Varial, so nothing was sent and no money moved.")
    : new WalletError("other", `Varial says: ${message}`);

function walletFor(address: string): Wallet {
  return {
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
  localStorage.setItem(CONNECTED_KEY, "yes");
  return walletFor(address);
}

/** The wallet connected on an earlier visit, if it still lets us see the account. Never opens a window. */
export async function knownWallet(): Promise<Wallet | null> {
  if (!localStorage.getItem(CONNECTED_KEY)) return null;
  const { address } = await getAddress();
  return address ? walletFor(address) : null;
}

export async function disconnectWallet() {
  localStorage.removeItem(CONNECTED_KEY);
  await leave(); // older versions don't know this one, which is fine: we have forgotten them
}

/** Follow the player to another account in the wallet. Returns a function that stops. */
export function watchWallet(current: string, onSwitch: (wallet: Wallet) => void): () => void {
  const watcher = new WatchWalletChanges(WATCH_MS);
  // It reports no address while the wallet is locked. That isn't a switch.
  watcher.watch(({ address }) => { if (address && address !== current) onSwitch(walletFor(address)); });
  return () => watcher.stop();
}
