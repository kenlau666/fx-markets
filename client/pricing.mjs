// Rates, and the test seller's quotes.

const ORACLE_ONE = 1e14;

/**
 * Oracle price (USD per unit) as the rate people quote (units per USD).
 * @param {bigint | number} price
 */
export const toRate = (price) => ORACLE_ONE / Number(price);

/** @param {number} rate */
export const toOraclePrice = (rate) => BigInt(Math.round(ORACLE_ONE / rate));

/** Yearly volatility against USD. Rough figures for test quotes, not market data. */
const VOLATILITY = /** @type {Record<string, number>} */ ({
  ARS: 0.2, BRL: 0.15, CLP: 0.13, COP: 0.15, INR: 0.05, KES: 0.08,
  MXN: 0.13, NGN: 0.18, PEN: 0.07, PHP: 0.06, TRY: 0.12, ZAR: 0.15,
});
const YEAR = 365 * 86_400;

/** @param {string} currency @param {number} seconds */
export const spread = (currency, seconds) =>
  (VOLATILITY[currency] ?? 0.15) * Math.sqrt(Math.max(seconds, 0) / YEAR);

/**
 * Chance that the rate ends below `strikeRate`, if moves are lognormal with no trend.
 * @param {{ currency: string, spotRate: number, strikeRate: number, seconds: number }} q
 */
export function chanceBelow({ currency, spotRate, strikeRate, seconds }) {
  const s = spread(currency, seconds);
  if (s === 0) return spotRate < strikeRate ? 1 : 0;
  return normalCdf(Math.log(strikeRate / spotRate) / s);
}

/**
 * A round rate about `sigmas` typical moves below today's.
 * @param {{ currency: string, spotRate: number, seconds: number, sigmas: number }} q
 */
export function roundStrikeBelow({ currency, spotRate, seconds, sigmas }) {
  const target = spotRate * Math.exp(-sigmas * spread(currency, seconds));
  // Steps of 5 in the fourth significant digit: 0.005 for BRL, 5 for NGN.
  const step = 5 * 10 ** (Math.floor(Math.log10(spotRate)) - 3);
  const rate = Math.floor(target / step) * step;
  return Number(rate.toPrecision(6));
}

/**
 * What a seller asks per contract: the fair chance of paying, plus 15%, in steps of
 * 0.1 TUSD. Undefined when the cover is too likely or too unlikely to be worth selling.
 * @param {number} chance
 * @param {bigint} payout
 * @returns {bigint | undefined}
 */
export function quote(chance, payout) {
  if (chance < 0.02 || chance > 0.8) return undefined;
  const STEP = 1_000_000n; // 0.1 TUSD
  const raw = BigInt(Math.ceil(Number(payout) * chance * 1.15));
  return ((raw + STEP - 1n) / STEP) * STEP;
}

/** Standard normal CDF (Abramowitz & Stegun 7.1.26, error below 1e-6). @param {number} x */
function normalCdf(x) {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const poly =
    t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erf = 1 - poly * Math.exp(-z * z);
  return x >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}
