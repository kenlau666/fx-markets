// How often does betting late win, and would it still pay if early bets won more? Replays the
// keeper's own rules on a week of Reflector's mainnet prices, always betting on the side the
// rate is on. It needs no keys and no network.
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

// The next version of the contract: winners share by stake x (time left)^2, not by stake alone.
const FEE = 0.02;
const STAKE = 10;
/** What a win adds to the stake, if the only others are the house, with as much on each side from the opening. */
const win = (part, house, early) => {
  const mine = STAKE * (early ? (1 - part) ** 2 : 1);
  return ((house * mine) / (mine + house)) * (1 - FEE);
};
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
const usd = (n) => `${n < 0 ? "-" : "+"}$${Math.abs(n).toFixed(2)}`;
const MOMENTS = [["as it opens", 0], ["a quarter of the way", 0.25], ["halfway", 0.5], ["three quarters", 0.75], ["at closing time", 1]];
const ANY = Array.from({ length: 101 }, (_, i) => i / 100);

console.log(`\nIf early bets won more (not live): $${STAKE} against the house's money alone, today and then`);
for (const [name, quick, today, then] of [["Quick markets", true, 10, 50], ["Longer markets", false, 25, 50]]) {
  console.log(`  ${name}, with $${today} from the house on each side today, and $${then} then`);
  const row = (label, parts) => {
    const [now, next] = [[today, false], [then, true]].map(([house, early]) => ({
      adds: usd(mean(parts.map((p) => win(p, house, early)))),
      follows: usd(mean(parts.map((p) => mean(betsAt(quick, p).map((b) => (b.right ? win(p, house, early) : -STAKE)))))),
    }));
    console.log(`    ${label.padEnd(20)}  a win adds ${now.adds}, then ${next.adds}   following the rate makes ${now.follows}, then ${next.follows}`);
  };
  for (const [label, part] of MOMENTS) row(label, [part]);
  row("at a random moment", ANY);
}
