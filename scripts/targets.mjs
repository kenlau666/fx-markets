const HOUR = 3600;
const DAY = 24 * HOUR;
/** Betting closes this long before settlement. */
export const CLOSE_BEFORE = HOUR;

/**
 * Settlement times the keeper keeps a market open for: the next 00, 06, 12 or 18 UTC at
 * least two hours away, the next noon at least a day away, and the next Friday noon at
 * least three days away. Never while currency markets are shut, when prices stand still.
 * @param {number} now Unix seconds.
 */
export function marketTimes(now) {
  const next = (/** @type {number} */ from, /** @type {number} */ every, /** @type {number} */ offset, ok = isTradingTime) => {
    let t = Math.ceil((from - offset) / every) * every + offset;
    while (!ok(t)) t += every;
    return t;
  };
  return [
    next(now + 2 * HOUR, 6 * HOUR, 0),
    next(now + DAY, DAY, 12 * HOUR),
    next(now + 3 * DAY, DAY, 12 * HOUR, (t) => isTradingTime(t) && new Date(t * 1000).getUTCDay() === 5),
  ].filter((t, i, all) => all.indexOf(t) === i);
}

/** Roughly when currencies trade: not at weekends, on Christmas Day or on New Year's Day. */
function isTradingTime(/** @type {number} */ t) {
  const d = new Date(t * 1000);
  const [day, hour] = [d.getUTCDay(), d.getUTCHours()];
  const holiday = ["12-25", "01-01"].includes(d.toISOString().slice(5, 10));
  return !holiday && day !== 6 && !(day === 0 && hour < 22) && !(day === 5 && hour >= 21);
}
