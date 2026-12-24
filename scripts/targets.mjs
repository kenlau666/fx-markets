const HOUR = 3600;
const DAY = 24 * HOUR;
const FRIDAY = 5;

/**
 * Settlement times the keeper keeps cover on sale for, all at 12:00 UTC:
 * the first at least a day away, and the first Friday at least three days away.
 * `sigmas` is how many typical moves below today's rate the strike sits.
 * @param {number} now Unix seconds.
 */
export function stockTargets(now) {
  const noonAfter = (t) => Math.ceil((t - 12 * HOUR) / DAY) * DAY + 12 * HOUR;
  let friday = noonAfter(now + 3 * DAY);
  while (new Date(friday * 1000).getUTCDay() !== FRIDAY) friday += DAY;
  return [
    { settleAt: noonAfter(now + DAY), sigmas: 0.5 },
    { settleAt: friday, sigmas: 0.8 },
  ];
}
