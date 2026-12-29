// A bet on its way to the chain.
import { type Bet, type Market, SEAL_MARGIN, type Side, TxError } from "@fx-markets/client";

export interface Sealing {
  market: Market;
  side: Side;
  stake: bigint;
  /** The bet's hash, once the pick is sealed. It finds the bet on the chain, whatever happens. */
  commitment?: string;
  /** The player approves it in a wallet. A test account signs by itself. */
  asks: boolean;
  /** It is signed. */
  approved?: boolean;
  hash?: string;
  /** Why sending it failed, in words, and whether it may have landed all the same. */
  error?: { text: string; unsure: boolean };
}

export type SealingState = "sending" | "placed" | "unsure" | "failed";

/** The chain has the last word: a bet that is on it was placed, whatever the network said. */
export function sealingState(s: Sealing, mine: Pick<Bet, "commitment">[]): SealingState {
  if (s.hash || (s.commitment && mine.some((b) => b.commitment === s.commitment))) return "placed";
  if (!s.error) return "sending";
  return s.error.unsure ? "unsure" : "failed";
}

/**
 * Who can read a placed bet's pick by now: nobody, or anyone. Its window can stay open for
 * longer than that takes to change.
 * - "sealed": betting is open.
 * - "closed": betting has closed, and the key comes out in seconds.
 * - "readable": the key is out, so anyone can read it, recorded on the chain or not.
 */
export function pickStage(m: Pick<Market, "closeAt">, now: number): "sealed" | "closed" | "readable" {
  return now < m.closeAt ? "sealed" : now < m.closeAt + SEAL_MARGIN ? "closed" : "readable";
}

/** Might a bet that failed with this error still be on the chain? */
export const mayHaveLanded = (e: unknown) => e instanceof TxError && e.outcome === "unknown";

/** Why this stake can't be bet, for the button, or null if it can. */
export function stakeProblem(amount: bigint, min: bigint, balance: bigint | null): string | null {
  if (amount <= 0n) return "Enter a stake";
  if (amount < min) return `The smallest stake is $${Number(min) / 1e7}`;
  if (balance !== null && amount > balance) return "More than you have";
  return null;
}
