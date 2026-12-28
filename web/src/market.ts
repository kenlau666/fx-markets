// Everything the app shows, loaded from the chain in a few requests.
import {
  type Market, RECENT_MARKETS, SETTLE_DELAY, TESTNET, assetScVal, loadBets, loadMarketBets, loadMarkets, loadUserBets, read,
  toRate, u64,
} from "@fx-markets/client";
import { CURRENCIES, FEE_BPS, KEEPER, MARKETS, MIRROR } from "./config";
import type { History } from "./rates";
import { type TrackRecord, trackRecord } from "./record";
import type { Spot, World } from "./world";

export * from "./world";

/** Markets that can't change any more, so they are loaded once. */
const final = new Map<number, Market>();
/** Markets the keeper is known to have bet on. */
const house = new Set<number>();
/** The keeper bets as soon as it opens a market, so it is among the first. */
const FIRST_BETS = 6;

export async function loadWorld(me: string | null): Promise<World> {
  const [count, spots, mine] = await Promise.all([
    read(TESTNET, MARKETS, "market_count").then(Number),
    loadSpots(),
    me ? loadUserBets(MARKETS, me) : [],
  ]);
  const first = Math.max(0, count - RECENT_MARKETS);
  const ids = new Set(Array.from({ length: count - first }, (_, i) => first + i));
  for (const b of mine) ids.add(b.marketId); // old bets may be in older markets
  const loadedAt = Math.floor(Date.now() / 1000);

  const changing = await loadMarkets(MARKETS, [...ids].filter((id) => !final.has(id)));
  for (const m of changing) {
    const over = m.bets === 0 ? loadedAt > m.closeAt + 60 : m.outcome !== "Pending" && m.opened === m.bets;
    if (over) final.set(m.id, m);
  }
  const markets = [...final.values(), ...changing.filter((m) => !final.has(m.id))].filter((m) => m.currency in CURRENCIES);
  const pending = markets.filter((m) => m.outcome === "Pending" && m.bets > 0);
  const due = pending.filter((m) => loadedAt >= m.settleAt + SETTLE_DELAY);
  const [ready] = await Promise.all([
    Promise.all(due.map(wouldSettle)).then((yes) => due.filter((_, i) => yes[i])),
    findHouseMoney(pending),
  ]);

  return {
    spots,
    copiedAt: Math.max(0, ...Object.values(spots).map((s) => s.at)),
    markets: new Map(markets.map((m) => [m.id, m])),
    house: new Set(markets.filter((m) => m.outcome === "Pending" && house.has(m.id)).map((m) => m.id)),
    ready: new Set(ready.map((m) => m.id)),
    mine: mine.reverse(),
    loadedAt,
  };
}

/** Only a trial run can tell: any one price in the window may be missing. */
const wouldSettle = (m: Market) => read(TESTNET, MARKETS, "settle", u64(m.id)).then(() => true, () => false);

async function findHouseMoney(some: Market[]) {
  const refs = some
    .filter((m) => !house.has(m.id))
    .flatMap((m) => Array.from({ length: Math.min(m.bets, FIRST_BETS) }, (_, id) => ({ marketId: m.id, id })));
  for (const b of await loadBets(MARKETS, refs)) if (b.user === KEEPER) house.add(b.marketId);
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

/** How many of an account's latest bets its track record covers. */
const RECORD_BETS = 500;

export interface AccountRecord extends TrackRecord {
  /** How many bets it covers, if there are older ones it leaves out. */
  latest?: number;
}

/** Any account's track record. Loaded only when someone looks at it. */
export async function loadRecord(user: string): Promise<AccountRecord> {
  const bets = await loadUserBets(MARKETS, user, RECORD_BETS + 1);
  const more = bets.length > RECORD_BETS;
  const covered = more ? bets.slice(1) : bets; // they come oldest first
  const ids = [...new Set(covered.map((b) => b.marketId))];
  const markets = new Map(ids.flatMap((id) => (final.has(id) ? [[id, final.get(id)!]] : [])));
  for (const m of await loadMarkets(MARKETS, ids.filter((id) => !markets.has(id)))) markets.set(m.id, m);
  await findHouseMoney([...markets.values()]);
  const now = Math.floor(Date.now() / 1000);
  return { ...trackRecord(covered, markets, (id) => house.has(id), now, FEE_BPS), latest: more ? RECORD_BETS : undefined };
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
