// The side pressed on a market's card, on its way to that market's page. It stays in memory:
// a pick must never be in the address, where it would end up in histories and shared links.
import type { Place } from "@fx-markets/client";

let carried: { marketId: number; place: Place } | null = null;

export const carryPlace = (marketId: number, place: Place) => { carried = { marketId, place }; };
export const carriedPlace = (marketId: number): Place | null => (carried?.marketId === marketId ? carried.place : null);
export const dropCarried = () => { carried = null; };
