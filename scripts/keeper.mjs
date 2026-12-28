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
 * The market the keeper already runs for a currency and settlement time, if there is one.
 * Anyone can create markets, so one without a house bet must have the usual terms and a
 * sane strike. One that has closed doesn't count: a noon market closes at midnight, and
 * there should be another to bet on that morning.
 * @param {Market[]} markets
 * @param {Terms} terms What the keeper would open now.
 * @param {(m: Market) => number} houseBets
 * @param {number} now
 */
export function existing(markets, terms, houseBets, now) {
  const same = markets.filter(
    (m) => m.currency === terms.currency && m.settleAt === terms.settleAt && m.records === terms.records && now < m.closeAt,
  );
  return same.find((m) => houseBets(m) > 0) ?? same.find(
    (m) =>
      m.closeAt === terms.closeAt && m.minRecords === terms.minRecords &&
      Math.abs(toRate(m.strike) / toRate(terms.strike) - 1) < 0.005,
  );
}

/** @param {string} currency @param {number} rate @param {{ closeAt: number, settleAt: number }} times @returns {Terms} */
export const usualTerms = (currency, rate, { closeAt, settleAt }) => ({
  currency, closeAt, settleAt, records: RECORDS, minRecords: MIN_RECORDS, strike: toOraclePrice(roundRate(rate)),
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
    const rate = toRate(prices[0].price);
    best = { currency, strike: toOraclePrice(Number(rate.toFixed(rateDecimals(rate)))), move };
  }
  return best.currency ? { currency: best.currency, strike: best.strike } : undefined;
}

/** @param {{ currency: string, strike: bigint }} pick @param {{ closeAt: number, settleAt: number }} times @returns {Terms} */
export const quickTerms = (pick, times) => ({ ...pick, ...times, records: 1, minRecords: 1 });

/**
 * The quick market already open for a settlement time. Only the keeper's own: a stranger
 * could set a strike that is as good as decided.
 * @param {Market[]} markets @param {number} settleAt @param {(m: Market) => number} houseBets
 */
export const existingQuick = (markets, settleAt, houseBets) =>
  markets.find((m) => isQuick(m) && m.settleAt === settleAt && houseBets(m) > 0);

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
