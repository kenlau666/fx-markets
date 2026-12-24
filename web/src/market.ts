// Everything the app shows, loaded from the chain in a few requests.
import {
  TESTNET, type Bet, type Market, type Side, assetScVal, loadMarketBets, loadMarkets, loadUserBets, read, toRate,
} from "@fx-markets/client";
import { CURRENCIES, MARKETS, MIRROR } from "./config";
import type { History } from "./rates";

const RECENT_MARKETS = 200;

export interface Spot {
  rate: number;
  at: number;
}
export interface World {
  /** The latest rate known for each currency. */
  spots: Record<string, Spot>;
  /** When prices were last copied to testnet, where markets settle. */
  copiedAt: number;
  /** Open and recent markets on the app's currencies, by ID. */
  markets: Map<number, Market>;
  /** This account's bets, newest first. */
  mine: Bet[];
  loadedAt: number;
}

export async function loadWorld(me: string | null): Promise<World> {
  const [count, spots, mine] = await Promise.all([
    read(TESTNET, MARKETS, "market_count").then(Number),
    loadSpots(),
    me ? loadUserBets(MARKETS, me) : [],
  ]);
  const first = Math.max(0, count - RECENT_MARKETS);
  const ids = new Set(Array.from({ length: count - first }, (_, i) => first + i));
  for (const b of mine) ids.add(b.marketId); // old bets may be in older markets
  const markets = await loadMarkets(MARKETS, [...ids]);
  return {
    spots,
    copiedAt: Math.max(0, ...Object.values(spots).map((s) => s.at)),
    markets: new Map(markets.filter((m) => m.currency in CURRENCIES).map((m) => [m.id, m])),
    mine: mine.reverse(),
    loadedAt: Math.floor(Date.now() / 1000),
  };
}

/** Prefer mainnet's own price where it is newer than the copy on testnet. */
export function withHistory(w: World, history: History): World {
  const spots = { ...w.spots };
  for (const [code, points] of Object.entries(history)) {
    const last = points.at(-1);
    if (last && last.at > (spots[code]?.at ?? 0)) spots[code] = last;
  }
  return { ...w, spots };
}

export const loadBetsIn = (m: Market) => loadMarketBets(MARKETS, m);

async function loadSpots(): Promise<Record<string, Spot>> {
  const spots = await Promise.all(
    Object.keys(CURRENCIES).map(async (code) => {
      const p = await read(TESTNET, MIRROR, "lastprice", assetScVal(code));
      return p ? ([[code, { rate: toRate(p.price), at: Number(p.timestamp) }]] as const) : [];
    }),
  );
  return Object.fromEntries(spots.flat());
}

/** Markets still taking bets. Anyone can create one, so skip strikes nowhere near today's rate. */
export function openMarkets(w: World, now: number): Market[] {
  return [...w.markets.values()]
    .filter((m) => {
      const spot = w.spots[m.currency];
      return m.outcome === "Pending" && now < m.closeAt && spot && Math.abs(toRate(m.strike) / spot.rate - 1) < 0.1;
    })
    .sort((a, b) => a.settleAt - b.settleAt || b.bets - a.bets);
}

/** Markets where betting has closed and somebody bet, latest first. */
export function closedMarkets(w: World, now: number): Market[] {
  return [...w.markets.values()]
    .filter((m) => m.bets > 0 && now >= m.closeAt)
    .sort((a, b) => b.settleAt - a.settleAt);
}

/** People think in units per dollar: a stronger currency means USD/BRL ends *below* the strike. */
export const wordFor = (side: Side) => (side === "Stronger" ? "below" : "above");
