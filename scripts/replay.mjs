// How often does betting late win, and would it still if the line were set after betting closes?
// Replays the keeper's own rules on a week of Reflector's mainnet prices, always betting on the
// side the rate is on, or on the way it was moving. It needs no keys and no network.
//
//   node replay.mjs
import { readFileSync } from "node:fs";
import { isQuick, toRate } from "@fx-markets/client";
import { existing, existingQuick, pickQuick, quickTerms, usualTerms } from "./keeper.mjs";
import { currenciesTrade, marketTimes, quickTimes } from "./targets.mjs";

const FILE = "data/reflector-fx-2026-12-28.csv"; // it says where the prices came from
const RESOLUTION = 300; // seconds between prices
const HISTORY = 19; // prices the keeper looks at to choose a quick market, as in keep.mjs
const DELAY = 60; // seconds from a price's time until the keeper has it; Reflector takes under 35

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

// Open every market the keeper would have, with one pass for each period.
const markets = [];
for (let time = first; time <= last; time += RESOLUTION) {
  const [latest] = known(time, HISTORY);
  const now = time + DELAY;
  for (const currency of currencies) {
    for (const when of marketTimes(now)) {
      const terms = usualTerms(currency, toRate(prices.get(latest)[currency], currency), when);
      // At the first price, these would have been open already, on a line we can't know.
      if (!existing(markets, terms, now)) markets.push({ ...terms, openAt: now, unknown: time === first });
    }
  }
  const quick = quickTimes(now, Infinity);
  if (!currenciesTrade(quick.settleAt) || existingQuick(markets, quick.settleAt) || time < first + (HISTORY - 1) * RESOLUTION) continue;
  const recent = known(time, HISTORY);
  const pick = pickQuick(Object.fromEntries(currencies.map((c) => [c, recent.map((t) => ({ price: prices.get(t)[c], timestamp: t }))])), now);
  if (pick) markets.push({ ...quickTerms(pick, quick), openAt: now });
}

/** The price a market settles on, as the contract works it out, or undefined if one is missing. */
function settlePrice({ currency, settleAt, records }) {
  const window = periodsBack(settleAt, records).map((t) => prices.get(t)?.[currency]);
  return window.every((p) => p) ? window.reduce((a, b) => a + b, 0n) / BigInt(records) : undefined;
}

/** Markets with a winner. The rest end in a refund, or would have been open before the first price. */
const played = markets.filter((m) => !m.unknown && m.settleAt <= last).flatMap((m) => {
  const end = settlePrice(m);
  return end === undefined || end === m.strike ? [] : [{ ...m, end }];
});

/** Bet on the side of the latest price from before a moment, `part` of the way from opening to closing. */
const betsAt = (quick, part) => played.filter((m) => isQuick(m) === quick).flatMap((m) => {
  const at = Math.round(m.openAt + part * (m.closeAt - m.openAt));
  // The price for that moment itself isn't out yet. A quick market closes between two prices.
  const [seen] = known(Math.ceil(at / RESOLUTION) * RESOLUTION - RESOLUTION, HISTORY);
  const price = prices.get(seen)[m.currency];
  if (price === m.strike) return [];
  return [{ distance: Math.abs(Number(price) / Number(m.strike) - 1), right: price > m.strike === m.end > m.strike }];
});

const day = (t) => new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ");
console.log(`${prices.size} prices for each of ${currencies.join(", ")}, ${day(first)} to ${day(last)} UTC`);
console.log("Betting at closing time on the side the rate is on:");
for (const [name, quick, close] of [["Quick markets", true, 0.0001], ["Longer markets", false, 0.0005]]) {
  for (const [label, from] of [["all", 0], [`rate at least ${close * 100}% from the line`, close]]) {
    const some = betsAt(quick, 1).filter((b) => b.distance >= from);
    const right = some.filter((b) => b.right).length;
    console.log(`  ${name}, ${label}: right in ${right} of ${some.length} (${Math.round((100 * right) / some.length)}%)`);
  }
}

// The next version, not live: the line is the first price after betting closes, not one set at the
// opening. The same markets again, each ending as long after its line as it does after closing now,
// or ten minutes for a quick one. The bettor still follows the rate: the way it moved before closing.
const LOOK_BACK = [["the last 5 minutes", 300], ["the last 10 minutes", 600], ["the last hour", 3600], ["the last 6 hours", 6 * 3600]];
const lined = markets.flatMap((m) => {
  if (m.unknown && isQuick(m)) return [];
  const lineAt = (Math.floor(m.closeAt / RESOLUTION) + 1) * RESOLUTION; // after closing, never at it
  const settleAt = isQuick(m) ? lineAt + 600 : m.settleAt;
  if (settleAt > last || !currenciesTrade(settleAt) || !currenciesTrade(lineAt)) return [];
  const line = prices.get(lineAt)?.[m.currency];
  const end = settlePrice({ ...m, settleAt });
  // The newest price anyone can have as betting closes.
  const seenAt = Math.ceil(m.closeAt / RESOLUTION) * RESOLUTION - RESOLUTION;
  return line === undefined || end === undefined ? [] : [{ ...m, line, end, seenAt }];
});
/** Two standard deviations of a coin tossed `n` times, in percent. */
const luck = (n) => Math.round(100 / Math.sqrt(n));

const share = (calls) => `right in ${calls.filter(Boolean).length} of ${calls.length} (${((100 * calls.filter(Boolean).length) / calls.length).toFixed(1)}%, where 19 coins in 20 land within ${luck(calls.length)} of 50)`;

console.log("\nIf the line were the first price after betting closes (not live), betting at closing time:");
for (const [name, quick] of [["Quick markets, ten minutes from line to result", true], ["Longer markets", false]]) {
  const all = lined.filter((m) => isQuick(m) === quick);
  const decided = all.filter((m) => m.end !== m.line);
  console.log(`  ${name}: ${all.length}, of which ${all.length - decided.length} tie`);
  for (const [label, back] of LOOK_BACK) {
    console.log(`    following ${label.padEnd(20)} ${share(decided.flatMap((m) => {
      const [now, then] = [m.seenAt, m.seenAt - back].map((t) => prices.get(t)?.[m.currency]);
      return now === undefined || then === undefined || now === then ? [] : [now > then === m.end > m.line];
    }))}`);
  }
  // Someone with a faster feed than Reflector can guess the line itself. This is the most that could tell them.
  console.log(`    even knowing the line already  ${share(decided.flatMap((m) => {
    const now = prices.get(m.seenAt)?.[m.currency];
    return now === undefined || now === m.line ? [] : [m.line > now === m.end > m.line];
  }))}`);
}
