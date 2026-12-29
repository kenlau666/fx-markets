// Prices as the oracle gives them (US dollars per unit, 14 decimals), and as people quote them:
// currencies in units per dollar (USD/BRL 5.65), crypto in dollars per unit (BTC/USD 48,600).
import { MAINNET } from "./stellar.mjs";

/** @import { Side } from "./seal.mjs" */
/** Which side of the line a price is on, as quoted. @typedef {"above" | "below"} Place */

const ORACLE_ONE = 1e14;

const CRYPTO = ["BTC", "ETH", "XLM"];
/** Crypto trades all week, and people quote it in dollars. @param {string} code */
export const isCrypto = (code) => CRYPTO.includes(code);

/** The Reflector contract on mainnet that has this price. @param {string} code */
export const oracleFor = (code) => (isCrypto(code) ? MAINNET.cryptoOracle : MAINNET.oracle);

/** "USD/BRL", "BTC/USD". @param {string} code */
export const pairOf = (code) => (isCrypto(code) ? `${code}/USD` : `USD/${code}`);

/** @param {bigint | number} price From the oracle. @param {string} code */
export const toRate = (price, code) => (isCrypto(code) ? Number(price) / ORACLE_ONE : ORACLE_ONE / Number(price));

/** @param {number} rate As quoted. @param {string} code */
export const toOraclePrice = (rate, code) => BigInt(Math.round(isCrypto(code) ? rate * ORACLE_ONE : ORACLE_ONE / rate));

/** @param {{ strike: bigint, currency: string }} m */
export const strikeRate = (m) => toRate(m.strike, m.currency);
/** @param {{ settlePrice: bigint, currency: string }} m */
export const settleRate = (m) => toRate(m.settlePrice, m.currency);

/**
 * Where the price ends if this side wins. A stronger real takes USD/BRL below the line; a
 * stronger bitcoin takes BTC/USD above it.
 * @param {Side} side @param {string} code @returns {Place}
 */
export const placeOf = (side, code) => ((side === "Stronger") === isCrypto(code) ? "above" : "below");

/** The side that wins if the price ends there. @param {Place} place @param {string} code @returns {Side} */
export const sideAt = (place, code) => ((place === "above") === isCrypto(code) ? "Stronger" : "Weaker");

/**
 * The round rate nearest to `rate`, in steps of 5 in the fourth significant digit:
 * 0.005 for BRL, 5 for NGN, 50 for BTC.
 * @param {number} rate
 */
export function roundRate(rate) {
  const step = 5 * 10 ** (Math.floor(Math.log10(rate)) - 3);
  return Number((Math.round(rate / step) * step).toPrecision(6));
}

/** Decimals people quote a rate with: 5.6527, 58.731, 1,398.5, 0.11084. @param {number} rate */
export const rateDecimals = (rate) => Math.min(6, Math.max(1, 4 - Math.floor(Math.log10(rate))));

/**
 * What Reflector stores for one period: the prices it has, in the order of its assets, and a
 * mask with a bit for each asset, lowest bit first, that says which those are.
 * @param {{ mask: Uint8Array, prices: (bigint | string)[] }} entry
 * @param {string[]} codes The oracle's assets, in order.
 * @returns {Record<string, bigint>}
 */
export function pricesIn({ mask, prices }, codes) {
  const listed = codes.filter((_, i) => (mask[i >> 3] >> (i & 7)) & 1);
  // If they don't match up, it is stored in some other way, and a price could be taken for another's.
  return listed.length === prices.length ? Object.fromEntries(listed.map((c, i) => [c, BigInt(prices[i])])) : {};
}
