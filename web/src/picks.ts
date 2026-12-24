// The chain can't tell you your own pick while it is sealed, so this browser remembers it.
// Losing this loses nothing but the reminder: the seal still opens when betting closes.
import type { Side } from "@fx-markets/client";
import { MARKETS } from "./config";

const key = (marketId: number, betId: number) => `fx-markets.pick.${MARKETS}.${marketId}.${betId}`;

export const rememberPick = (marketId: number, betId: number, side: Side) =>
  localStorage.setItem(key(marketId, betId), side);

export function rememberedPick(marketId: number, betId: number): Side | undefined {
  const v = localStorage.getItem(key(marketId, betId));
  return v === "Stronger" || v === "Weaker" ? v : undefined;
}
