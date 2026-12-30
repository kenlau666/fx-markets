// When the keeper's markets open, close and settle.
import { LINE_AFTER, PRICE_LAG, QUICK_LENGTH, isCrypto, isQuick } from "@fx-markets/client";

/** @import { Market } from "@fx-markets/client" */
/** @typedef {{ closeAt: number, lineAt: number, settleAt: number }} Times */

const HOUR = 3600;
const DAY = 24 * HOUR;
/**
 * The keeper's longer markets. Each settles at the next allowed time at least `ahead` away,
 * and its line is the price `length` before that. Betting closes just before the line, so
 * whoever waits until then knows no more about where the price goes from it than anyone else.
 */
const KINDS = [
  { every: 6 * HOUR, offset: 0, ahead: 8 * HOUR, length: 6 * HOUR }, // 00, 06, 12 or 18 UTC
  { every: DAY, offset: 12 * HOUR, ahead: DAY, length: 12 * HOUR }, // noon, from tomorrow
  { every: DAY, offset: 12 * HOUR, ahead: 3 * DAY, length: DAY, fridays: true }, // noon on a Friday
];

/**
 * When betting on the keeper's longer markets closes, when they take their line and when they
 * settle. Never with a line or a result from while currency markets are shut: prices stand
 * still then, and what they do when trading starts again can be known from other places.
 * @param {number} now Unix seconds.
 * @returns {Times[]}
 */
export function marketTimes(now) {
  return KINDS.map(({ every, offset, ahead, length, fridays }) => {
    let settleAt = Math.ceil((now + ahead - offset) / every) * every + offset;
    while (!tradesThroughout(timesOf(settleAt, length)) || (fridays && new Date(settleAt * 1000).getUTCDay() !== 5)) settleAt += every;
    return timesOf(settleAt, length);
  }).filter((m, i, all) => all.findIndex((o) => o.settleAt === m.settleAt) === i);
}

/** @param {number} settleAt @param {number} length From the line to the result. @returns {Times} */
const timesOf = (settleAt, length) => ({ closeAt: settleAt - length - LINE_AFTER, lineAt: settleAt - length, settleAt });

/** Do currencies trade from when betting closes, and at the result? @param {{ closeAt: number, settleAt: number }} m */
const tradesThroughout = (m) => currenciesTrade(m.closeAt) && currenciesTrade(m.settleAt);

const QUICK_EVERY = 600;
/** Open the next quick market while the last one still takes bets for this long. */
const QUICK_LEAD = 180;
/** Seconds the keeper takes to pay, once the price is there. */
const QUICK_PAYOUT = 120;

/**
 * The quick market that should be taking bets now, or none if the keeper won't be there to
 * finish it. What it is on depends on whether currencies trade: see `quickAssets`.
 * @param {number} now @param {number} until When the keeper stops.
 * @returns {Times | undefined}
 */
export function quickTimes(now, until) {
  const settleAt = Math.ceil((now + QUICK_LEAD + LINE_AFTER + QUICK_LENGTH) / QUICK_EVERY) * QUICK_EVERY;
  if (settleAt + PRICE_LAG + QUICK_PAYOUT > until) return undefined;
  return timesOf(settleAt, QUICK_LENGTH);
}

/** How long before currency markets shut the coins' prices are needed, to see how much each has moved. */
const COIN_LEAD = 2.5 * HOUR;

/**
 * What a quick market at these times may be on: a currency, or a coin if currency markets are
 * shut for any of it, so that there is always a round to play.
 * @param {Times} times @param {string[]} currencies @param {string[]} coins
 */
export const quickAssets = (times, currencies, coins) => (tradesThroughout(times) ? currencies : coins);

/**
 * Are the coins' prices needed on testnet? Not while only currencies are being bet on, so that
 * those never have to wait for a second oracle. The last round on a coin takes its line and
 * settles just after they open again. Anyone can open another market on a coin, but that isn't
 * a reason.
 * @param {number} now
 * @param {Pick<Market, "currency" | "outcome" | "records" | "closeAt" | "lineAt" | "settleAt">[]} markets
 */
export const coinsNeeded = (now, markets) => !currenciesTrade(now) || !currenciesTrade(now + COIN_LEAD)
  || markets.some((m) => isCrypto(m.currency) && m.outcome === "Pending" && isQuick(m) && !tradesThroughout(m) && (m.lineAt ?? m.settleAt) <= now);

/** Is it roughly when currencies trade? Not at weekends, on Christmas Day or on New Year's Day. @param {number} t */
export function currenciesTrade(t) {
  const d = new Date(t * 1000);
  const [day, hour] = [d.getUTCDay(), d.getUTCHours()];
  const holiday = ["12-25", "01-01"].includes(d.toISOString().slice(5, 10));
  return !holiday && day !== 6 && !(day === 0 && hour < 22) && !(day === 5 && hour >= 21);
}
