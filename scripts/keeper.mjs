// What the keeper should do next, worked out from what is on the chain. Nothing here
// touches the network, so every rule can be tested; keep.mjs carries the decisions out.
import {
  RESOLUTION, SEAL_MARGIN, SETTLE_DELAY, VOID_AFTER, claimsOpen, isQuick, payoutOf, rateDecimals, roundRate,
  toOraclePrice, toRate,
} from "@fx-markets/client";

/** @import { Bet, Market, Terms } from "@fx-markets/client" */

/** Markets settle on a 30-minute average. */
const RECORDS = 6;
/**
 * All of them. With fewer, anyone could settle on part of the window whenever the relayer is
 * late, and would do so when that part suits them. The price is that one missing period
 * refunds the market, six hours after its settlement time.
 */
const MIN_RECORDS = RECORDS;
/** Older winners have been paid by an earlier pass. Failing that, they can collect in the app. */
const PAY_WITHIN = 3 * 86_400;
/** The key to the seals can be a few seconds late. */
const KEY_DELAY = 10;
const PASS_EVERY = 60;
const SHORTEST_WAIT = 5;

/** Are there still jobs to do on this market, now or later? @param {Market} m @param {number} now */
export function isLive(m, now) {
  if (m.bets === 0) return now < m.closeAt;
  return m.outcome === "Pending" || now < m.settledAt + PAY_WITHIN;
}

/**
 * Past periods that unsettled markets will average, so that a late pass can't skip them.
 * @param {Market[]} markets @param {number} now
 */
export function periodsToSettle(markets, now) {
  const wanted = markets
    .filter((m) => m.outcome === "Pending" && m.bets > 0 && m.settleAt > now - VOID_AFTER)
    .flatMap((m) => Array.from({ length: m.records }, (_, k) => m.settleAt - k * RESOLUTION));
  return [...new Set(wanted)].filter((ts) => ts <= now - RESOLUTION);
}

/** @param {Market} m @param {number} now */
export const picksDue = (m, now) =>
  m.opened < m.bets && now >= m.closeAt + SEAL_MARGIN + KEY_DELAY && !claimsOpen(m, now);

/**
 * Settling before the last period is mirrored would average fewer prices, or none.
 * @param {Market} m @param {number} mirrorAt The mirror's latest period. @param {number} now
 */
export const settleDue = (m, mirrorAt, now) =>
  m.outcome === "Pending" && m.bets > 0 && now >= m.settleAt + SETTLE_DELAY &&
  (mirrorAt >= m.settleAt || now >= m.settleAt + VOID_AFTER);

/** Bets that are owed money. @param {Market} m @param {Bet[]} bets @param {number} feeBps @param {number} now */
export const betsToPay = (m, bets, feeBps, now) =>
  claimsOpen(m, now) ? bets.filter((b) => !b.paid && payoutOf(m, b, feeBps) > 0n) : [];

/**
 * The markets the keeper may put house money on: those it has bet on before, and those it
 * created in this run, in case betting on them failed. Anyone can create a market, with a
 * strike that is as good as decided, and the contract doesn't say who did. So one that a run
 * created just before it was cut off stays empty, and the next run opens another.
 * @template {{ id: number }} M
 * @param {Market[]} markets @param {M[]} created @param {(m: Market) => number} houseBets
 * @returns {(Market | M)[]}
 */
export function ownMarkets(markets, created, houseBets) {
  const backed = markets.filter((m) => houseBets(m) > 0);
  return [...backed, ...created.filter((c) => !backed.some((m) => m.id === c.id))];
}

/**
 * The market the keeper already runs for a currency and settlement time, if there is one,
 * whatever its strike. One that has closed doesn't count: a noon market closes at midnight,
 * and there should be another to bet on that morning.
 * @template {Terms} M
 * @param {M[]} own From `ownMarkets`.
 * @param {Terms} terms What the keeper would open now.
 * @param {number} now
 */
export const existing = (own, terms, now) =>
  own.find(
    (m) => m.currency === terms.currency && m.settleAt === terms.settleAt && m.records === terms.records && now < m.closeAt,
  );

/** @param {string} currency @param {number} rate @param {{ closeAt: number, settleAt: number }} times @returns {Terms} */
export const usualTerms = (currency, rate, { closeAt, settleAt }) => ({
  currency, closeAt, settleAt, records: RECORDS, minRecords: MIN_RECORDS, strike: toOraclePrice(roundRate(rate), currency),
});

/**
 * The sides the keeper still has to back on a market: one bet on each, in the given order.
 * @param {number} placed How many it has already placed there. @param {boolean} strongerFirst
 * @returns {("Stronger" | "Weaker")[]}
 */
export const houseSides = (placed, strongerFirst) =>
  (strongerFirst ? /** @type {const} */ (["Stronger", "Weaker"]) : /** @type {const} */ (["Weaker", "Stronger"])).slice(placed);

const QUICK_MOVE = 2; // periods, about as long as a quick market's bets are open
const MIN_SAMPLES = 10;
const MIN_CHANGED = 0.9;
/**
 * A thousandth of a percent. On mainnet prices from Monday 21 to Thursday 24 December 2026,
 * the liveliest currency moved at least 2.5 times this before every quick market. Accepting
 * prices that change less often doesn't help: at half the periods, the price stood still
 * from closing to settlement in 12% of the rounds that added, against 2% this way.
 */
const MIN_MEDIAN_MOVE = 0.00001;

/**
 * The currency for the next quick market: the one that has moved most in the last hour or
 * so. None if they all stand still, because then the result would be a tie or a foregone
 * conclusion. The strike is the latest rate, to the last digit people quote.
 * @param {Record<string, { price: bigint, timestamp: number }[]>} history Newest first.
 * @param {number} now
 * @returns {{ currency: string, strike: bigint } | undefined}
 */
export function pickQuick(history, now) {
  let best = { currency: "", strike: 0n, move: 0 };
  for (const [currency, prices] of Object.entries(history)) {
    if (!prices.length || now - prices[0].timestamp > QUICK_MOVE * RESOLUTION) continue;
    const at = new Map(prices.map((p) => [p.timestamp, Number(p.price)]));
    /** Relative moves over this many periods, wherever both ends are known. @param {number} periods */
    const moves = (periods) => [...at].flatMap(([ts, price]) => {
      const before = at.get(ts - periods * RESOLUTION);
      return before ? [Math.abs(price / before - 1)] : [];
    }).sort((a, b) => a - b);
    const steps = moves(1);
    const longer = moves(QUICK_MOVE);
    const move = longer[longer.length >> 1] ?? 0;
    if (longer.length < MIN_SAMPLES || steps.filter((s) => s > 0).length < MIN_CHANGED * steps.length) continue;
    if (move < MIN_MEDIAN_MOVE || move <= best.move) continue;
    const rate = toRate(prices[0].price, currency);
    best = { currency, strike: toOraclePrice(Number(rate.toFixed(rateDecimals(rate))), currency), move };
  }
  return best.currency ? { currency: best.currency, strike: best.strike } : undefined;
}

/** How long currencies wait for coins that can't be copied. Markets settle ten minutes after their time. */
const COIN_PATIENCE = 2 * 60;

/**
 * Copies currencies and coins together, because a period can be written only once. But if that
 * keeps failing, whatever the reason, the currencies go alone: coins must never hold them up.
 * @param {(codes: string[]) => Promise<unknown>} copy Copies the prices of these, or throws.
 * @param {() => number} now
 */
export function currenciesFirst(copy, now) {
  let failingSince = 0;
  return async (/** @type {string[]} */ currencies, /** @type {string[]} */ coins) => {
    if (coins.length) {
      try {
        await copy([...currencies, ...coins]);
        failingSince = 0;
        return;
      } catch (e) {
        failingSince ||= now();
        if (now() - failingSince < COIN_PATIENCE) throw e;
        console.warn(`copying currencies without coins: ${/** @type {any} */ (e)?.message}`);
      }
    }
    await copy(currencies);
  };
}

/** @param {{ currency: string, strike: bigint }} pick @param {{ closeAt: number, settleAt: number }} times @returns {Terms} */
export const quickTerms = (pick, times) => ({ ...pick, ...times, records: 1, minRecords: 1 });

/**
 * The keeper's quick market for a settlement time, if it has opened one.
 * @template {Terms} M
 * @param {M[]} own From `ownMarkets`. @param {number} settleAt
 */
export const existingQuick = (own, settleAt) => own.find((m) => isQuick(m) && m.settleAt === settleAt);

/**
 * Seconds until the next pass: a minute, or less if something falls due sooner.
 * @param {Market[]} markets @param {number} now
 */
export function nextPassIn(markets, now) {
  const due = markets
    .filter((m) => m.outcome === "Pending" && m.bets > 0)
    .flatMap((m) => [m.closeAt + SEAL_MARGIN + KEY_DELAY, m.settleAt + SETTLE_DELAY])
    .filter((at) => at > now);
  return Math.max(SHORTEST_WAIT, Math.min(PASS_EVERY, ...due.map((at) => at - now)));
}
