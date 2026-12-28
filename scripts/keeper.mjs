// What the keeper should do next, worked out from what is on the chain. Nothing here
// touches the network, so every rule can be tested; keep.mjs carries the decisions out.
import {
  RESOLUTION, SEAL_MARGIN, SETTLE_DELAY, VOID_AFTER, claimsOpen, payoutOf, roundRate, toOraclePrice, toRate,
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
 * sane strike.
 * @param {Market[]} markets
 * @param {Terms} terms What the keeper would open now.
 * @param {(m: Market) => number} houseBets
 */
export function existing(markets, terms, houseBets) {
  const same = markets.filter(
    (m) => m.currency === terms.currency && m.settleAt === terms.settleAt && m.records === terms.records,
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
