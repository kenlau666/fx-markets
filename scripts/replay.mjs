// How often does betting late win, when the line is known from the start and when it isn't?
// Replays our keeper's rules, the first ones and the new ones, on a week of Reflector's mainnet
// prices. The bettor always follows the rate: the side of the line it is on, or while there is no
// line, the way it was moving. It needs no keys and no network.
//
//   node replay.mjs
//
// It knows only Reflector's own prices. For what a live exchange price adds, see live-price.mjs.
import { readFileSync } from "node:fs";
import { isQuick, rateDecimals, roundRate, toOraclePrice, toRate } from "@fx-markets/client";
import { existing, existingQuick, pickQuick, quickTerms, usualTerms } from "./keeper.mjs";
import { currenciesTrade, marketTimes, quickAssets, quickTimes } from "./targets.mjs";

const FILE = "data/reflector-fx-2026-12-28.csv"; // it says where the prices came from
const HOUR = 3600;
const RESOLUTION = 300; // seconds between prices
const HISTORY = 19; // prices the keeper looks at to choose a quick market, as in keep.mjs
const DELAY = 60; // seconds from a price's time until the keeper has it; Reflector takes under 45

const [header, ...rows] = readFileSync(new URL(FILE, import.meta.url), "utf8").trim().split("\n").filter((l) => !l.startsWith("#"));
const currencies = header.split(",").slice(1);
/** Prices by time: { BRL: 17625010336317n, … } */
const prices = new Map(rows.map((row) => {
  const [time, ...values] = row.split(",");
  return [Number(time), Object.fromEntries(currencies.map((c, i) => [c, BigInt(values[i])]))];
}));
const [first, last] = [Math.min(...prices.keys()), Math.max(...prices.keys())];
const periodsBack = (from, n) => Array.from({ length: n }, (_, k) => from - k * RESOLUTION);
/** The latest `n` periods up to a time, newest first, without any that are missing. */
const known = (time, n) => periodsBack(time, n).filter((t) => prices.has(t));

/** The rules until the end of December 2026: a line set at the opening, and longer markets closing hours ahead. */
const FIRST_RULES = {
  longer: (now) => [
    { every: 6 * HOUR, offset: 0, ahead: 8 * HOUR, closes: 6 * HOUR },
    { every: 24 * HOUR, offset: 12 * HOUR, ahead: 24 * HOUR, closes: 12 * HOUR },
    { every: 24 * HOUR, offset: 12 * HOUR, ahead: 72 * HOUR, closes: 24 * HOUR, fridays: true },
  ].map(({ every, offset, ahead, closes, fridays }) => {
    let settleAt = Math.ceil((now + ahead - offset) / every) * every + offset;
    while (!currenciesTrade(settleAt) || (fridays && new Date(settleAt * 1000).getUTCDay() !== 5)) settleAt += every;
    return { settleAt, closeAt: settleAt - closes };
  }).filter((m, i, all) => all.findIndex((o) => o.settleAt === m.settleAt) === i),
  quick: (now) => {
    const settleAt = Math.ceil((now + 300) / 600) * 600; // three minutes to bet, closing two before the price
    return currenciesTrade(settleAt) ? { settleAt, closeAt: settleAt - 120 } : undefined;
  },
  /** Longer markets had a round line, quick ones the latest rate to the last digit people quote. */
  strike: (rate, quick) => (quick ? Number(rate.toFixed(rateDecimals(rate))) : roundRate(rate)),
};
/** The new ones, straight from the keeper: the line comes after betting closes. */
const RULES = {
  longer: marketTimes,
  quick: (now) => {
    const times = quickTimes(now, Infinity);
    return quickAssets(times, ["a currency"], []).length ? times : undefined;
  },
};

/** Open every market the keeper would have, with one pass for each period. */
function open(rules) {
  const markets = [];
  const add = (terms, now, more = {}) => {
    const rate = toRate(prices.get(known(now - DELAY, HISTORY)[0])[terms.currency], terms.currency);
    const strike = rules.strike ? toOraclePrice(rules.strike(rate, terms.records === 1), terms.currency) : 0n;
    markets.push({ ...terms, strike, ...more });
  };
  for (let time = first; time <= last; time += RESOLUTION) {
    const now = time + DELAY;
    for (const currency of currencies) {
      for (const when of rules.longer(now)) {
        const terms = usualTerms(currency, when);
        // At the first price, these would have been open already, on a line we can't know.
        if (!existing(markets, terms, now)) add(terms, now, { unknown: rules.strike && time === first });
      }
    }
    const quick = rules.quick(now);
    if (!quick || existingQuick(markets, quick.settleAt) || time < first + (HISTORY - 1) * RESOLUTION) continue;
    const recent = known(time, HISTORY);
    const pick = pickQuick(Object.fromEntries(currencies.map((c) => [c, recent.map((t) => ({ price: prices.get(t)[c], timestamp: t }))])), now);
    if (pick) add(quickTerms(pick, quick), now);
  }
  return markets.filter((m) => !m.unknown && m.settleAt <= last);
}

/** The price a market settles on, as the contract works it out, or undefined if one is missing. */
function settlePrice({ currency, settleAt, records }) {
  const window = periodsBack(settleAt, records).map((t) => prices.get(t)?.[currency]);
  return window.every((p) => p) ? window.reduce((a, b) => a + b, 0n) / BigInt(records) : undefined;
}

/** Markets with both prices. Those that end on their line are ties, and end in a refund. */
const ended = (markets) => markets.flatMap((m) => {
  const line = m.strike || prices.get(m.lineAt)?.[m.currency];
  const end = settlePrice(m);
  return line === undefined || end === undefined ? [] : [{ ...m, line, end }];
});

/** The newest price anyone can have as betting closes. The one for that moment itself isn't out yet. */
const seenAt = (m, back = 0) => {
  const at = Math.ceil(m.closeAt / RESOLUTION) * RESOLUTION - RESOLUTION - back;
  return prices.get(back ? at : known(at, HISTORY)[0])?.[m.currency];
};

const day = (t) => new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ");
console.log(`${prices.size} prices for each of ${currencies.join(", ")}, ${day(first)} to ${day(last)} UTC`);

console.log("\nThe first rules, with the line set at the opening. Betting at closing time on the side the rate is on:");
const fixed = ended(open(FIRST_RULES));
for (const [name, quick, close] of [["Quick markets", true, 0.0001], ["Longer markets", false, 0.0005]]) {
  const bets = fixed.filter((m) => isQuick(m) === quick && m.end !== m.line).flatMap((m) => {
    const price = seenAt(m);
    return price === m.line ? [] : [{ distance: Math.abs(Number(price) / Number(m.line) - 1), right: price > m.line === m.end > m.line }];
  });
  for (const [label, from] of [["all", 0], [`rate at least ${close * 100}% from the line`, close]]) {
    const some = bets.filter((b) => b.distance >= from);
    const right = some.filter((b) => b.right).length;
    console.log(`  ${name}, ${label}: right in ${right} of ${some.length} (${Math.round((100 * right) / some.length)}%)`);
  }
}

/** Two standard deviations of a coin tossed `n` times, in percent. */
const luck = (n) => Math.round(100 / Math.sqrt(n));
const share = (calls) => {
  const right = calls.filter(Boolean).length;
  return `right in ${right} of ${calls.length} (${((100 * right) / calls.length).toFixed(1)}%)`;
};

console.log("\nThe new rules, with the line five minutes after closing. Betting at closing time on the way the rate was moving:");
const LOOK_BACK = [["the last 5 minutes", 300], ["the last 10 minutes", 600], ["the last hour", HOUR], ["the last 6 hours", 6 * HOUR]];
const later = ended(open(RULES));
/** Our longer markets have few different times in a week, so this is the same with a line every hour of it. */
const hourly = ended([6, 12, 24].flatMap((hours) => currencies.flatMap((currency) =>
  Array.from({ length: Math.floor((last - first) / HOUR) }, (_, i) => Math.ceil(first / HOUR + i) * HOUR)
    .map((lineAt) => usualTerms(currency, { closeAt: lineAt - RESOLUTION, lineAt, settleAt: lineAt + hours * HOUR }))
    .filter((m) => currenciesTrade(m.closeAt) && currenciesTrade(m.settleAt)))));
for (const [name, all] of [
  ["Quick markets", later.filter(isQuick)], ["Longer markets", later.filter((m) => !isQuick(m))], ["Longer markets, if one started every hour", hourly],
]) {
  const decided = all.filter((m) => m.end !== m.line);
  const ends = new Set(all.map((m) => m.settleAt)).size;
  // Markets that end together, or overlap, aren't separate evidence. So the times are counted, not the markets.
  console.log(`  ${name}: ${all.length} that settle at ${ends} different times, ${all.length - decided.length} of them ties. Luck: 50%, give or take ${luck(ends)} or more`);
  for (const [label, back] of LOOK_BACK) {
    console.log(`    following ${label.padEnd(20)} ${share(decided.flatMap((m) => {
      const [now, then] = [seenAt(m), seenAt(m, back)];
      return now === undefined || then === undefined || now === then ? [] : [now > then === m.end > m.line];
    }))}`);
  }
}
