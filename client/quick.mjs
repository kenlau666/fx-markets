// Quick markets: a whole round, from bet to payout, in one sitting. They are ordinary
// markets on the same contract. What makes one quick is its terms: its line is the price five
// minutes after betting closes, and it settles on the price ten minutes after that.

/** @import { Market } from "./markets.mjs" */

/**
 * Seconds between betting closing and the line. A Reflector price is an average of the five
 * minutes up to its time, so with any less, part of the line would be known while people can bet.
 */
export const LINE_AFTER = 300;
/** Seconds from the line to the price it is compared with. */
export const QUICK_LENGTH = 600;
/** On the first contract, whose lines were set at the opening: from closing to the result. */
const FIRST_CLOSE_BEFORE = 120;

/** @param {Pick<Market, "records" | "closeAt" | "lineAt" | "settleAt">} m */
export const isQuick = (m) =>
  m.records === 1 && (typeof m.lineAt === "number"
    ? m.lineAt - m.closeAt === LINE_AFTER && m.settleAt - m.lineAt === QUICK_LENGTH
    : m.settleAt - m.closeAt === FIRST_CLOSE_BEFORE);
