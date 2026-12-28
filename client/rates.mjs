// Oracle prices (USD per unit, 14 decimals) and the rates people quote (units per USD).
const ORACLE_ONE = 1e14;

/** @param {bigint | number} price */
export const toRate = (price) => ORACLE_ONE / Number(price);

/** @param {number} rate */
export const toOraclePrice = (rate) => BigInt(Math.round(ORACLE_ONE / rate));

/**
 * The round rate nearest to `rate`, in steps of 5 in the fourth significant digit:
 * 0.005 for BRL, 5 for NGN.
 * @param {number} rate
 */
export function roundRate(rate) {
  const step = 5 * 10 ** (Math.floor(Math.log10(rate)) - 3);
  return Number((Math.round(rate / step) * step).toPrecision(6));
}

/** Decimals people quote a rate with: 5.6527, 58.731, 1,398.5. @param {number} rate */
export const rateDecimals = (rate) => Math.min(4, Math.max(1, 4 - Math.floor(Math.log10(rate))));
