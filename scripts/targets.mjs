// When the keeper's markets open, close and settle.
import { QUICK_CLOSE_BEFORE, SETTLE_DELAY } from "@fx-markets/client";

const HOUR = 3600;
const DAY = 24 * HOUR;
/**
 * The keeper's longer markets. Each settles at the next allowed time at least `ahead` away,
 * and stops taking bets `closes` before that.
 *
 * Winners share the losing stakes by size alone, so betting late costs nothing and tells you
 * more: near the end you can see which side the rate is on. A contract can't stop people
 * from waiting, but closing hours ahead leaves the rate time to cross the line again.
 */
const KINDS = [
  { every: 6 * HOUR, offset: 0, ahead: 8 * HOUR, closes: 6 * HOUR }, // 00, 06, 12 or 18 UTC
  { every: DAY, offset: 12 * HOUR, ahead: DAY, closes: 12 * HOUR }, // noon, from tomorrow
  { every: DAY, offset: 12 * HOUR, ahead: 3 * DAY, closes: DAY, fridays: true }, // noon on a Friday
];

/**
 * When the keeper's longer markets settle, and when betting on them closes. Never settling
 * while currency markets are shut, when prices stand still.
 * @param {number} now Unix seconds.
 * @returns {{ settleAt: number, closeAt: number }[]}
 */
export function marketTimes(now) {
  return KINDS.map(({ every, offset, ahead, closes, fridays }) => {
    let settleAt = Math.ceil((now + ahead - offset) / every) * every + offset;
    while (!isTradingTime(settleAt) || (fridays && new Date(settleAt * 1000).getUTCDay() !== 5)) settleAt += every;
    return { settleAt, closeAt: settleAt - closes };
  }).filter((m, i, all) => all.findIndex((o) => o.settleAt === m.settleAt) === i);
}

const QUICK_EVERY = 600;
/** Open the next quick market while the last one still has this long to run. */
const QUICK_LEAD = 180;
/** Seconds after the settlement delay in which the keeper settles and pays. */
const QUICK_PAYOUT = 120;

/**
 * The quick market that should be taking bets now, or none while currency markets are shut,
 * or when the keeper won't be there to finish it.
 * @param {number} now @param {number} until When the keeper stops.
 * @returns {{ settleAt: number, closeAt: number } | undefined}
 */
export function quickTimes(now, until) {
  const settleAt = Math.ceil((now + QUICK_LEAD + QUICK_CLOSE_BEFORE) / QUICK_EVERY) * QUICK_EVERY;
  if (!isTradingTime(settleAt) || settleAt + SETTLE_DELAY + QUICK_PAYOUT > until) return undefined;
  return { settleAt, closeAt: settleAt - QUICK_CLOSE_BEFORE };
}

/** Roughly when currencies trade: not at weekends, on Christmas Day or on New Year's Day. */
function isTradingTime(/** @type {number} */ t) {
  const d = new Date(t * 1000);
  const [day, hour] = [d.getUTCDay(), d.getUTCHours()];
  const holiday = ["12-25", "01-01"].includes(d.toISOString().slice(5, 10));
  return !holiday && day !== 6 && !(day === 0 && hour < 22) && !(day === 5 && hour >= 21);
}
