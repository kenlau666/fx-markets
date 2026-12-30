// What to show from everything on the chain. Nothing here touches the network.
import {
  type Bet, type Market, SEAL_MARGIN, type Side, dueAt, isQuick, settlesFrom, sideAt,
} from "@fx-markets/client";
import { lineOf } from "./words.ts";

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
  /** Markets below this number are on the contract that this one replaced. */
  firstMarket?: number;
}

/** Old markets keep their page and stay in "My bets", but we don't send anyone new to them: their rules favour late bets. */
const isOpen = (w: World, m: Market, now: number) => m.outcome === "Pending" && now < m.closeAt && m.id >= (w.firstMarket ?? 0);

/** Our longer markets still taking bets, soonest first. */
export const openMarkets = (w: World, now: number): Market[] =>
  [...w.markets.values()]
    .filter((m) => isOpen(w, m, now) && w.house.has(m.id) && !isQuick(m))
    .sort((a, b) => a.settleAt - b.settleAt);

/**
 * Open markets that someone else created and somebody bet on. They are listed after ours and
 * never shown first. Strikes nowhere near today's rate are left out.
 */
export const strangersMarkets = (w: World, now: number): Market[] =>
  [...w.markets.values()]
    .filter((m) => {
      const [spot, line] = [w.spots[m.currency], lineOf(m)];
      const absurd = !spot || (line !== null && Math.abs(line / spot.rate - 1) >= 0.1);
      return isOpen(w, m, now) && m.bets > 0 && !w.house.has(m.id) && !absurd;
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
    const late = w.loadedAt - dueAt(m);
    return isQuick(m) && w.house.has(m.id) && late > SETTLING_LATE && late < GIVEN_UP;
  });
  return w.loadedAt - w.copiedAt < PRICES_LATE && !overdue;
}

/** The quick market to offer now, if there is one that will be quick. */
export function quickMarket(w: World, now: number): Market | undefined {
  if (!keeperOnTime(w)) return undefined;
  return [...w.markets.values()]
    .filter((m) => isQuick(m) && w.house.has(m.id) && isOpen(w, m, now) && m.closeAt - now >= QUICK_MIN_LEFT)
    .sort((a, b) => a.closeAt - b.closeAt)[0];
}

/** Is something about to change that this visitor may be watching? */
export function isBusy(w: World, now: number): boolean {
  const mine = new Set(w.mine.map((b) => b.marketId));
  return [...w.markets.values()].some((m) => {
    if (m.outcome !== "Pending") return mine.has(m.id) && now < m.settledAt + 120; // being paid out
    if (!mine.has(m.id) && !w.house.has(m.id)) return false;
    const closing = now > m.closeAt - 90 && now < m.closeAt + SEAL_MARGIN + 90;
    const starting = typeof m.lineAt === "number" && m.strike === 0n && now > m.lineAt && now < m.lineAt + 300;
    const settling = now > settlesFrom(m) && now < dueAt(m) + 300;
    return closing || starting || settling;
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
  return w.loadedAt < dueAt(m) + LEDGER_LAG ? "unknown" : "no";
}

/** What people other than the house put on each side, once every pick is open. */
export function crowdOf(bets: { user: string; stake: bigint; side?: Side }[], currency: string, house: string) {
  const crowd = bets.filter((b) => b.user !== house);
  const people = new Set(crowd.map((b) => b.user)).size;
  if (people < 2 || bets.some((b) => !b.side)) return null;
  const on = (side: Side) => crowd.reduce((n, b) => (b.side === side ? n + b.stake : n), 0n);
  return { people, above: on(sideAt("above", currency)), below: on(sideAt("below", currency)) };
}
