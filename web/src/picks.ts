// The chain can't tell you your own pick while it is sealed, so this browser remembers it.
// Losing this loses nothing but the reminder: the seal still opens when betting closes.
import { type Bet, type Market, type Side, payoutOf } from "@fx-markets/client";
import { FEE_BPS, MARKETS } from "./config";
import type { World } from "./market";

/**
 * Picks are kept by the bet's hash. That is known before the bet is sent, so the pick is
 * safe even if the page closes, or the network goes quiet, before the bet has a number.
 */
const key = (commitment: string) => `fx-markets.pick.${commitment}`;
/** Bets made before 28 December were kept by number. */
const oldKey = (b: Bet) => `fx-markets.pick.${MARKETS}.${b.marketId}.${b.id}`;

export const rememberPick = (commitment: string, side: Side) => localStorage.setItem(key(commitment), side);

export function rememberedPick(b: Bet): Side | undefined {
  const v = localStorage.getItem(key(b.commitment)) ?? localStorage.getItem(oldKey(b));
  return v === "Stronger" || v === "Weaker" ? v : undefined;
}

const winKey = (b: Bet) => `fx-markets.win-seen.${MARKETS}.${b.marketId}.${b.id}`;

/** A winning bet made in this browser, that has been paid and not yet celebrated. */
export function unseenWin(w: World): { bet: Bet; market: Market } | undefined {
  for (const bet of w.mine) {
    const market = w.markets.get(bet.marketId);
    if (!market || !bet.paid || !rememberedPick(bet) || localStorage.getItem(winKey(bet))) continue;
    if (bet.pick === market.outcome && payoutOf(market, bet, FEE_BPS) > bet.stake) return { bet, market };
  }
}

export const sawWin = (b: Bet) => localStorage.setItem(winKey(b), "yes");
