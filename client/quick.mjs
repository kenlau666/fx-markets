// Quick markets: a whole round, from bet to payout, in one sitting. They are ordinary
// markets on the same contract. What makes one quick is its terms: it settles on a single
// price, and betting closes two minutes before it.

/** @import { Market } from "./markets.mjs" */

/** Seconds between betting closing and the price a quick market settles on. */
export const QUICK_CLOSE_BEFORE = 120;

/** @param {Pick<Market, "records" | "closeAt" | "settleAt">} m */
export const isQuick = (m) => m.records === 1 && m.settleAt - m.closeAt === QUICK_CLOSE_BEFORE;
