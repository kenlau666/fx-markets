// The chain can't tell you your own pick while it is sealed, so this browser remembers it.
// Losing this loses nothing but the reminder: the seal still opens when betting closes.
import { type Bet, type Market, type Side, payoutOf } from "@fx-markets/client";
import { FEE_BPS, MARKETS } from "./config";
import type { World } from "./market";

const key = (marketId: number, betId: number) => `fx-markets.pick.${MARKETS}.${marketId}.${betId}`;

export const rememberPick = (marketId: number, betId: number, side: Side) =>
  localStorage.setItem(key(marketId, betId), side);

export function rememberedPick(marketId: number, betId: number): Side | undefined {
  const v = localStorage.getItem(key(marketId, betId));
  return v === "Stronger" || v === "Weaker" ? v : undefined;
}

const winKey = (b: Bet) => `fx-markets.win-seen.${MARKETS}.${b.marketId}.${b.id}`;

/** A winning bet that has been paid, and that this browser hasn't celebrated yet. */
export function unseenWin(w: World): { bet: Bet; market: Market } | undefined {
  for (const bet of w.mine) {
    const market = w.markets.get(bet.marketId);
    if (!market || !bet.paid || localStorage.getItem(winKey(bet))) continue;
    if (bet.pick === market.outcome && payoutOf(market, bet, FEE_BPS) > bet.stake) return { bet, market };
  }
}

export const sawWin = (b: Bet) => localStorage.setItem(winKey(b), "yes");
