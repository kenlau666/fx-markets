// How far a bet has come, for the line that shows it: approve, sealed, picks open, paid.
import { type Market, SEAL_MARGIN, dueAt } from "@fx-markets/client";
import type { BetState } from "./bet-state";
import type { Sealing, SealingState } from "./sealing";

export interface Progress {
  /** Steps done, from 0 to 4. The next one is under way. */
  done: number;
  /** How it ended, or why it stopped. */
  end?: "paid" | "back" | "lost" | "owed" | "failed" | "unsure";
}

/** When winners should have their money: within a minute or so of the market settling. */
export const paidAt = (m: Pick<Market, "lineAt" | "settleAt">) => dueAt(m) + 60;

/** A bet that is on the chain. */
export function betProgress(m: Pick<Market, "closeAt">, state: BetState, now: number): Progress {
  if (state.step === "lost") return { done: 4, end: "lost" };
  if (state.step === "paid") return { done: 4, end: state.refund ? "back" : "paid" };
  if (state.step === "owed") return { done: 3, end: "owed" };
  return { done: now < m.closeAt + SEAL_MARGIN ? 2 : 3 };
}

/** A bet on its way there. */
export function sealingProgress(s: Pick<Sealing, "approved">, state: Exclude<SealingState, "placed">): Progress {
  const done = s.approved ? 1 : 0;
  return state === "sending" ? { done } : { done, end: state };
}
