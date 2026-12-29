// Everything the app shows, loaded from the chain in a few requests.
import {
  type Market, RECENT_MARKETS, SETTLE_DELAY, TESTNET, assetScVal, loadBets, loadMarketBets, loadMarkets, loadUserBets, read,
  toRate, u64,
} from "@fx-markets/client";
import { CURRENCIES, FEE_BPS, KEEPER, MARKETS, MIRROR } from "./config";
import { type HouseMoney, findHouseMoney } from "./house";
import type { History } from "./rates";
import { type TrackRecord, latestBets, trackRecord } from "./record";
import type { Spot, World } from "./world";

export * from "./world";

/** Markets that can't change any more, so they are loaded once. */
const final = new Map<number, Market>();
const house: HouseMoney = { markets: new Set(), read: new Map() };
const findHouse = (some: Market[]) => findHouseMoney(some, house, KEEPER, (refs) => loadBets(MARKETS, refs));

export async function loadWorld(me: string | null): Promise<World> {
  const spotsLoading = loadSpots();
  spotsLoading.catch(() => {}); // reported below, where it is awaited
  const [count, mine] = await Promise.all([
    read(TESTNET, MARKETS, "market_count").then(Number),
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
  const [spots, ready] = await Promise.all([
    spotsLoading,
    Promise.all(due.map(wouldSettle)).then((yes) => due.filter((_, i) => yes[i])),
    findHouse(pending),
  ]);

  return {
    spots,
    copiedAt: Math.max(0, ...Object.values(spots).map((s) => s.at)),
    markets: new Map(markets.map((m) => [m.id, m])),
    house: new Set(markets.filter((m) => m.outcome === "Pending" && house.markets.has(m.id)).map((m) => m.id)),
    ready: new Set(ready.map((m) => m.id)),
    mine: mine.reverse(),
    loadedAt,
  };
}

/** Only a trial run can tell: any one price in the window may be missing. */
const wouldSettle = (m: Market) => read(TESTNET, MARKETS, "settle", u64(m.id)).then(() => true, () => false);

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
  // One more than it covers, to see whether there are any older ones.
  const { bets, latest } = latestBets(await loadUserBets(MARKETS, user, RECORD_BETS + 1), RECORD_BETS);
  const ids = [...new Set(bets.map((b) => b.marketId))];
  const markets = new Map(ids.flatMap((id) => (final.has(id) ? [[id, final.get(id)!]] : [])));
  for (const m of await loadMarkets(MARKETS, ids.filter((id) => !markets.has(id)))) markets.set(m.id, m);
  await findHouse([...markets.values()]);
  const now = Math.floor(Date.now() / 1000);
  return { ...trackRecord(bets, markets, (id) => house.markets.has(id), now, FEE_BPS), latest };
}

export const loadBetsIn = (m: Market) => loadMarketBets(MARKETS, m);

async function loadSpots(): Promise<Record<string, Spot>> {
  const spots = await Promise.all(
    Object.keys(CURRENCIES).map(async (code) => {
      const p = await read(TESTNET, MIRROR, "lastprice", assetScVal(code));
      return p ? ([[code, { rate: toRate(p.price, code), at: Number(p.timestamp) }]] as const) : [];
    }),
  );
  return Object.fromEntries(spots.flat());
}
