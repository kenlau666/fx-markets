// What is happening to a bet, and what can be done about it.
import { type Bet, type Market, SEAL_MARGIN, SETTLE_DELAY, claimsOpen, payoutOf } from "@fx-markets/client";

export type BetState =
  | { step: "sealed" } // betting is open; nobody can read the pick
  | { step: "openable" } // betting has closed; the seal can be decrypted
  | { step: "waiting" } // the pick is open; the settlement price isn't due yet
  | { step: "priceless" } // the price is due, but not all of it is on testnet yet
  | { step: "settling" } // it is due just now, and the app hasn't checked for the price yet
  | { step: "settleable" }
  | { step: "counting" } // settled, but other picks are still sealed
  | { step: "lost" }
  | { step: "owed" | "paid"; amount: bigint; refund: boolean };

/** @param settles Would the contract settle this market now? See `canSettle`. */
export function betState(m: Market, bet: Bet, now: number, feeBps: number, settles: "yes" | "no" | "unknown"): BetState {
  if (m.outcome === "Pending") {
    if (now >= m.settleAt + SETTLE_DELAY) return { step: ({ yes: "settleable", no: "priceless", unknown: "settling" } as const)[settles] };
    if (bet.pick) return { step: "waiting" };
    return { step: now < m.closeAt + SEAL_MARGIN ? "sealed" : "openable" };
  }
  if (!claimsOpen(m, now)) return { step: bet.pick ? "counting" : "openable" };
  const amount = payoutOf(m, bet, feeBps);
  if (amount === 0n) return { step: "lost" };
  const refund = m.outcome === "Void" || bet.pick !== m.outcome;
  return { step: bet.paid ? "paid" : "owed", amount, refund };
}
