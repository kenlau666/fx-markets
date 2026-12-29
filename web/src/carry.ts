// The side pressed on a market's card, on its way to that market's page. It stays in memory:
// a pick must never be in the address, where it would end up in histories and shared links.
import type { Side } from "@fx-markets/client";

let carried: { marketId: number; side: Side } | null = null;

export const carrySide = (marketId: number, side: Side) => { carried = { marketId, side }; };
export const carriedSide = (marketId: number): Side | null => (carried?.marketId === marketId ? carried.side : null);
export const dropCarried = () => { carried = null; };
