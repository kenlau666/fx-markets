// The chain can't tell you your own pick while it is sealed, so this browser remembers it.
// Losing this loses nothing but the reminder: the seal still opens when betting closes.
import type { Bet, Market, Side } from "@fx-markets/client";
import { FEE_BPS, contractOf } from "./config";
import type { World } from "./market";
import { netOf } from "./words";

/**
 * Picks are kept by the bet's hash. That is known before the bet is sent, so the pick is
 * safe even if the page closes, or the network goes quiet, before the bet has a number.
 */
const key = (commitment: string) => `fx-markets.pick.${commitment}`;
/** Bets made before 28 December were kept by number. */
const oldKey = (b: Bet) => `fx-markets.pick.${contractOf(b.marketId)}.${b.marketId}.${b.id}`;

export const rememberPick = (commitment: string, side: Side) => localStorage.setItem(key(commitment), side);

export function rememberedPick(b: Bet): Side | undefined {
  const v = localStorage.getItem(key(b.commitment)) ?? localStorage.getItem(oldKey(b));
  return v === "Stronger" || v === "Weaker" ? v : undefined;
}

const winKey = (b: Bet) => `fx-markets.win-seen.${contractOf(b.marketId)}.${b.marketId}.${b.id}`;

export interface Win {
  market: Market;
  /** All of this account's bets on it. */
  bets: Bet[];
  /** What they made together, after any that lost. */
  net: bigint;
}

/**
 * A market on which bets from this browser made money, all of it paid and not yet celebrated.
 * Someone who backed both sides and lost more on one than they won on the other hasn't won.
 */
export function unseenWin(w: Pick<World, "mine" | "markets">): Win | undefined {
  for (const id of new Set(w.mine.map((b) => b.marketId))) {
    const [market, bets] = [w.markets.get(id), w.mine.filter((b) => b.marketId === id)];
    const right = bets.filter((b) => b.pick === market?.outcome);
    if (!market || !right.length || right.some((b) => !b.paid || localStorage.getItem(winKey(b))) || !right.some(rememberedPick)) continue;
    const net = netOf(market, bets, FEE_BPS);
    if (net !== null && net > 0n) return { market, bets, net };
  }
}

export const sawWin = (win: Win) => win.bets.forEach((b) => localStorage.setItem(winKey(b), "yes"));
