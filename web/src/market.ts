// Everything the app shows, loaded from the chain in a few requests.
import {
  TESTNET, type Offer, type Series, assetScVal, loadCovers, loadOffers, loadSeries, read, toRate,
} from "@fx-markets/client";
import { COVER, CURRENCIES, MIRROR } from "./config";

const RECENT_SERIES = 200;

export interface Spot {
  rate: number;
  at: number;
}
export interface HeldCover {
  series: Series;
  offer: Offer;
  quantity: number;
  paid: boolean;
}
export interface Market {
  spots: Record<string, Spot>;
  series: Series[];
  held: HeldCover[];
  loadedAt: number;
}

export async function loadMarket(me: string | null): Promise<Market> {
  const [count, spots, covers] = await Promise.all([
    read(TESTNET, COVER, "series_count").then(Number),
    loadSpots(),
    me ? loadCovers(COVER, me) : [],
  ]);
  const first = Math.max(0, count - RECENT_SERIES);
  const [series, offers] = await Promise.all([
    loadSeries(COVER, Array.from({ length: count - first }, (_, i) => first + i)),
    loadOffers(COVER, covers.map((c) => c.offerId)),
  ]);
  // Cover from long ago may be in a series older than the ones just loaded.
  const known = new Map(series.map((s) => [s.id, s]));
  const older = [...new Set(offers.map((o) => o.seriesId))].filter((id) => !known.has(id));
  for (const s of await loadSeries(COVER, older)) known.set(s.id, s);

  const held = covers.flatMap(({ offerId, quantity, paid }) => {
    const offer = offers.find((o) => o.id === offerId);
    const s = offer && known.get(offer.seriesId);
    return s ? { series: s, offer, quantity, paid } : [];
  });
  return { spots, series: [...known.values()], held: held.reverse(), loadedAt: Math.floor(Date.now() / 1000) };
}

async function loadSpots(): Promise<Record<string, Spot>> {
  const spots = await Promise.all(
    Object.keys(CURRENCIES).map(async (code) => {
      const p = await read(TESTNET, MIRROR, "lastprice", assetScVal(code));
      return p ? ([[code, { rate: toRate(p.price), at: Number(p.timestamp) }]] as const) : [];
    }),
  );
  return Object.fromEntries(spots.flat());
}

export const left = (o: Offer) => o.quantity - o.sold;

/** The cheapest offer that can fill `contracts`, or else the one with the most left. */
export function bestOffer(s: Series, contracts: number, me: string | null): Offer | undefined {
  const open = s.offers.filter((o) => left(o) > 0 && o.seller !== me);
  const enough = open.filter((o) => left(o) >= contracts);
  if (enough.length) return enough.reduce((a, b) => (b.premium < a.premium ? b : a));
  return open.sort((a, b) => left(b) - left(a))[0];
}

/**
 * Series worth showing. Anyone can create one, so skip strikes nowhere near today's
 * rate, and cover that pays when the dollar rises (this app is for people paid in it).
 */
export function openSeries(m: Market, currency: string, now: number): Series[] {
  const spot = m.spots[currency];
  if (!spot) return [];
  return m.series
    .filter((s) => {
      const ratio = toRate(s.strike) / spot.rate;
      return (
        s.currency === currency && s.outcome === "Pending" && s.paysIf === "Above" &&
        now < s.closeAt && ratio > 0.7 && ratio < 1.05
      );
    })
    .sort((a, b) => a.settleAt - b.settleAt || Number(a.strike - b.strike));
}
