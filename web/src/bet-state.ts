// What is happening to a bet, and what can be done about it.
import { type Bet, type Market, SEAL_MARGIN, SETTLE_DELAY, VOID_AFTER, claimsOpen, payoutOf } from "@fx-markets/client";

export type BetState =
  | { step: "sealed" } // betting is open; nobody can read the pick
  | { step: "openable" } // betting has closed; the seal can be decrypted
  | { step: "waiting" } // the pick is open; the settlement price isn't due yet
  | { step: "priceless" } // the price is due, but isn't on testnet yet
  | { step: "settleable" }
  | { step: "counting" } // settled, but other picks are still sealed
  | { step: "lost" }
  | { step: "owed" | "paid"; amount: bigint; refund: boolean };

/**
 * Can anyone settle this market now? Only our relayer can bring the price to testnet, so
 * "due" isn't enough. After six hours without it, settling refunds everyone.
 * @param copiedAt The latest price on testnet.
 */
export function canSettle(m: Market, copiedAt: number, now: number): boolean {
  const due = m.outcome === "Pending" && now >= m.settleAt + SETTLE_DELAY;
  return due && (copiedAt >= m.settleAt || now >= m.settleAt + VOID_AFTER);
}

export function betState(m: Market, bet: Bet, now: number, feeBps: number, copiedAt: number): BetState {
  if (m.outcome === "Pending") {
    if (now >= m.settleAt + SETTLE_DELAY) return { step: canSettle(m, copiedAt, now) ? "settleable" : "priceless" };
    if (bet.pick) return { step: "waiting" };
    return { step: now < m.closeAt + SEAL_MARGIN ? "sealed" : "openable" };
  }
  if (!claimsOpen(m, now)) return { step: bet.pick ? "counting" : "openable" };
  const amount = payoutOf(m, bet, feeBps);
  if (amount === 0n) return { step: "lost" };
  const refund = m.outcome === "Void" || bet.pick !== m.outcome;
  return { step: bet.paid ? "paid" : "owed", amount, refund };
}
