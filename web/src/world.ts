// What to show from everything on the chain. Nothing here touches the network.
import {
  type Bet, type Market, QUICK_CLOSE_BEFORE, SEAL_MARGIN, SETTLE_DELAY, type Side, isQuick, toRate,
} from "@fx-markets/client";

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
  /** Unsettled markets with our keeper's money in them. Anyone can create a market, so this tells ours apart. */
  house: Set<number>;
  /** Markets that the contract would settle now, because they are due and it has every price it needs. */
  ready: Set<number>;
  /** This account's bets, newest first. */
  mine: Bet[];
  loadedAt: number;
}

const isOpen = (m: Market, now: number) => m.outcome === "Pending" && now < m.closeAt;

/** Our longer markets still taking bets, soonest first. */
export const openMarkets = (w: World, now: number): Market[] =>
  [...w.markets.values()]
    .filter((m) => isOpen(m, now) && w.house.has(m.id) && !isQuick(m))
    .sort((a, b) => a.settleAt - b.settleAt);

/**
 * Open markets that someone else created and somebody bet on. They are listed after ours and
 * never shown first. Strikes nowhere near today's rate are left out.
 */
export const strangersMarkets = (w: World, now: number): Market[] =>
  [...w.markets.values()]
    .filter((m) => {
      const spot = w.spots[m.currency];
      return isOpen(m, now) && m.bets > 0 && !w.house.has(m.id) && spot && Math.abs(toRate(m.strike) / spot.rate - 1) < 0.1;
    })
    .sort((a, b) => a.settleAt - b.settleAt);

/** Markets where betting has closed and somebody bet, latest first. */
export const closedMarkets = (w: World, now: number): Market[] =>
  [...w.markets.values()]
    .filter((m) => m.bets > 0 && now >= m.closeAt)
    .sort((a, b) => b.settleAt - a.settleAt);

/** Prices are normally on testnet within ten minutes of the time they are for. */
const PRICES_LATE = 15 * 60;
const SETTLING_LATE = 5 * 60;
/** After this, a quick market lacks its price for good, which says nothing about the next one. */
const GIVEN_UP = 30 * 60;
const QUICK_MIN_LEFT = 45; // too little time to choose and seal

/** Is the keeper doing its jobs on time? If not, a quick market wouldn't be quick. */
export function keeperOnTime(w: World): boolean {
  const overdue = [...w.markets.values()].some((m) => {
    const late = w.loadedAt - m.settleAt - SETTLE_DELAY;
    return isQuick(m) && w.house.has(m.id) && late > SETTLING_LATE && late < GIVEN_UP;
  });
  return w.loadedAt - w.copiedAt < PRICES_LATE && !overdue;
}

/** The quick market to offer now, if there is one that will be quick. */
export function quickMarket(w: World, now: number): Market | undefined {
  if (!keeperOnTime(w)) return undefined;
  return [...w.markets.values()]
    .filter((m) => isQuick(m) && w.house.has(m.id) && isOpen(m, now) && m.closeAt - now >= QUICK_MIN_LEFT)
    .sort((a, b) => a.closeAt - b.closeAt)[0];
}

/** The keeper opens a quick market for every ten minutes, this long or more before it closes. */
const QUICK_EVERY = 600;
const QUICK_LEAD = 180;

/**
 * Why no quick market is on offer, as far as the app can tell:
 * - "shut": currency markets are, until about `until`.
 * - "late": the keeper is behind with prices or payouts.
 * - "unknown": the keeper is on time and could have opened one. It doesn't when no currency
 *   moves, or when its run ends too soon to finish the round, and the chain doesn't say which.
 */
export type NoQuickMarket = { why: "shut"; until: number } | { why: "late" } | { why: "unknown" };

export function whyNoQuickMarket(w: World, now: number): NoQuickMarket {
  const next = Math.ceil((now + QUICK_LEAD + QUICK_CLOSE_BEFORE) / QUICK_EVERY) * QUICK_EVERY;
  let until = next;
  while (!isTradingTime(until)) until += QUICK_EVERY;
  if (until > next) return { why: "shut", until };
  return { why: keeperOnTime(w) ? "unknown" : "late" };
}

/** When the keeper opens markets: the same hours as in scripts/targets.mjs, which a test compares. */
function isTradingTime(t: number): boolean {
  const d = new Date(t * 1000);
  const [day, hour] = [d.getUTCDay(), d.getUTCHours()];
  const holiday = ["12-25", "01-01"].includes(d.toISOString().slice(5, 10));
  return !holiday && day !== 6 && !(day === 0 && hour < 22) && !(day === 5 && hour >= 21);
}

/** Is something about to change that this visitor may be watching? */
export function isBusy(w: World, now: number): boolean {
  const mine = new Set(w.mine.map((b) => b.marketId));
  return [...w.markets.values()].some((m) => {
    if (m.outcome !== "Pending") return mine.has(m.id) && now < m.settledAt + 120; // being paid out
    if (!mine.has(m.id) && !w.house.has(m.id)) return false;
    const closing = now > m.closeAt - 90 && now < m.closeAt + SEAL_MARGIN + 90;
    const settling = now > m.settleAt + SETTLE_DELAY && now < m.settleAt + SETTLE_DELAY + 300;
    return closing || settling;
  });
}

/** The trial run uses the time of Stellar's latest ledger, which is a little behind the clock. */
const LEDGER_LAG = 30;

/**
 * Would the contract settle this market, which is due? "unknown" until the app has looked since
 * it fell due. Without that, the moment before every payout would look like a missing price.
 */
export function canSettle(w: World, m: Market): "yes" | "no" | "unknown" {
  if (w.ready.has(m.id)) return "yes";
  return w.loadedAt < m.settleAt + SETTLE_DELAY + LEDGER_LAG ? "unknown" : "no";
}

/** What people other than the house put on each side, once every pick is open. */
export function crowdOf(bets: { user: string; stake: bigint; side?: Side }[], house: string) {
  const crowd = bets.filter((b) => b.user !== house);
  const people = new Set(crowd.map((b) => b.user)).size;
  if (people < 2 || bets.some((b) => !b.side)) return null;
  const on = (side: Side) => crowd.reduce((n, b) => (b.side === side ? n + b.stake : n), 0n);
  return { people, above: on("Weaker"), below: on("Stronger") };
}

/** People think in units per dollar: a stronger currency means USD/BRL ends *below* the strike. */
export const wordFor = (side: Side) => (side === "Stronger" ? "below" : "above");
