// How often does betting late win? Replays the keeper's own rules on a week of Reflector's
// mainnet prices, always betting at closing time on the side the rate is on. It needs no
// keys and no network.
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
      if (!existing(markets, terms, now)) markets.push({ ...terms, unknown: time === first });
    }
  }
  const quick = quickTimes(now, Infinity);
  if (!currenciesTrade(quick.settleAt) || existingQuick(markets, quick.settleAt) || time < first + (HISTORY - 1) * RESOLUTION) continue;
  const recent = known(time, HISTORY);
  const pick = pickQuick(Object.fromEntries(currencies.map((c) => [c, recent.map((t) => ({ price: prices.get(t)[c], timestamp: t }))])), now);
  if (pick) markets.push(quickTerms(pick, quick));
}

/** The price a market settles on, as the contract works it out, or undefined if one is missing. */
function settlePrice({ currency, settleAt, records }) {
  const window = periodsBack(settleAt, records).map((t) => prices.get(t)?.[currency]);
  return window.every((p) => p) ? window.reduce((a, b) => a + b, 0n) / BigInt(records) : undefined;
}

/** Bet at closing time on the side of the latest price. Markets that end in a refund are left out. */
const bets = markets.filter((m) => !m.unknown && m.settleAt <= last).flatMap((m) => {
  // The price for closing time itself isn't out yet. A quick market closes between two prices.
  const [seen] = known(Math.ceil(m.closeAt / RESOLUTION) * RESOLUTION - RESOLUTION, HISTORY);
  const end = settlePrice(m);
  const price = prices.get(seen)[m.currency];
  if (end === undefined || end === m.strike || price === m.strike) return [];
  return [{ quick: isQuick(m), distance: Math.abs(Number(price) / Number(m.strike) - 1), right: price > m.strike === end > m.strike }];
});

const day = (t) => new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ");
console.log(`${prices.size} prices for each of ${currencies.join(", ")}, ${day(first)} to ${day(last)} UTC`);
console.log("Betting at closing time on the side the rate is on:");
for (const [name, quick, close] of [["Quick markets", true, 0.0001], ["Longer markets", false, 0.0005]]) {
  for (const [label, from] of [["all", 0], [`rate at least ${close * 100}% from the line`, close]]) {
    const some = bets.filter((b) => b.quick === quick && b.distance >= from);
    const right = some.filter((b) => b.right).length;
    console.log(`  ${name}, ${label}: right in ${right} of ${some.length} (${Math.round((100 * right) / some.length)}%)`);
  }
}
