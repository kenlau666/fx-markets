// Can someone with a live exchange price beat a coin round? Reflector's price for a coin is all the
// dollars traded over all the coins, across the five minutes up to its time. So whoever bets inside
// those minutes has already seen part of the price. This measures how much that is worth, on eight
// days of Reflector's real prices for bitcoin, ether and lumens. It needs no keys.
//
//   node live-price.mjs
//
// How Reflector works a price out: "How a price is calculated" in
// https://github.com/reflector-network/reflector-node/blob/master/docs/how-it-works.md
//
// The live prices are Coinbase's public one-minute candles for the same days, downloaded each time
// because they aren't ours to pass on. Reflector reads Coinbase and nine other exchanges.
import { readFileSync } from "node:fs";

const FILE = "data/reflector-coins-2026-12-29.csv"; // it says where the prices came from
const MIN = 60;
const PERIOD = 5 * MIN;

const [header, ...rows] = readFileSync(new URL(FILE, import.meta.url), "utf8").trim().split("\n").filter((l) => !l.startsWith("#"));
const coins = header.split(",").slice(1);
const times = rows.map((r) => Number(r.split(",")[0]));
/** Reflector's prices: { BTC: Map(time -> price) } */
const oracle = Object.fromEntries(coins.map((c, i) => [c, new Map(rows.map((r) => r.split(",")).map((r) => [Number(r[0]), Number(r[i + 1]) / 1e14]))]));

/** One-minute candles by the time each one ends: { close, mid }. @param {string} coin @param {number} from @param {number} to */
async function candles(coin, from, to) {
  const found = new Map();
  for (let start = from; start < to; start += 290 * MIN) {
    const query = new URLSearchParams({ granularity: String(MIN), start: iso(start), end: iso(Math.min(to, start + 289 * MIN)) });
    for (let tries = 1; ; tries++) {
      const answer = await fetch(`https://api.exchange.coinbase.com/products/${coin}-USD/candles?${query}`, { headers: { "user-agent": "fx-markets" } }).catch(() => undefined);
      if (answer?.ok) {
        for (const [time, low, high, open, close] of await answer.json()) found.set(time + MIN, { close, mid: (low + high + open + close) / 4 });
        break;
      }
      if (tries === 8) throw new Error(`Coinbase didn't answer for ${coin}`);
      await new Promise((r) => setTimeout(r, 1000 * tries));
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  return found;
}
const iso = (t) => new Date(t * 1000).toISOString();
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;

/**
 * How often these bets were right. The coins mostly move together, so three of them are hardly
 * more evidence than one: the give or take is two standard deviations of a coin tossed once for
 * each round, not once for each bet.
 * @param {(boolean | undefined)[][]} calls By coin: was each bet right? Undefined if there was none.
 */
const share = (calls) => {
  const made = calls.map((c) => c.filter((x) => x !== undefined));
  const percent = (list) => (100 * list.filter(Boolean).length) / list.length;
  const all = made.flat();
  return `${percent(all).toFixed(1)}%  (${all.filter(Boolean).length} of ${all.length}; ${coins.map((c, i) => `${c} ${percent(made[i]).toFixed(0)}`).join(", ")})`;
};

/** What someone watching Coinbase knows about one coin. @param {string} coin @param {Map<number, { close: number, mid: number }>} live */
function bettor(coin, live) {
  const posted = oracle[coin];
  /** The five minutes up to `end`, as far as they have happened by `now`, with today's price for the rest. */
  const guess = (end, now) => {
    const minutes = Array.from({ length: PERIOD / MIN }, (_, k) => end - k * MIN);
    const seen = minutes.map((t) => (t <= now ? live.get(t)?.mid : live.get(now)?.close));
    return seen.every((p) => p) ? mean(seen) : undefined;
  };
  /** Coinbase and Reflector differ a little. The last hour's prices that are already out say by how much. */
  const scale = (now) => {
    const out = Array.from({ length: 12 }, (_, k) => Math.floor((now - MIN) / PERIOD) * PERIOD - k * PERIOD);
    const ratios = out.flatMap((t) => (posted.has(t) && guess(t, t) ? [posted.get(t) / guess(t, t)] : []));
    return ratios.length ? mean(ratios) : undefined;
  };
  return { posted, guess, scale, price: (t) => live.get(t)?.close };
}

const side = (a, b) => (a === undefined || b === undefined || a === b ? undefined : a > b);
const right = (call, up) => (call === undefined || up === undefined ? undefined : call === up);

console.log(`${times.length} Reflector prices for each of ${coins.join(", ")}, ${iso(times[0]).slice(0, 16)} to ${iso(times.at(-1)).slice(0, 16)} UTC`);
const all = Object.fromEntries(await Promise.all(coins.map(async (c) => [c, bettor(c, await candles(c, times[0] - 2 * 3600, times.at(-1)))])));

console.log("\nHow far Reflector's price is from Coinbase's (typical difference, in hundredths of a percent):");
for (const [label, value] of [["the price at that moment", (b, t) => b.price(t)], ["the five minutes before it", (b, t) => b.guess(t, t)]]) {
  console.log(`  ${label.padEnd(28)}${coins.map((c) => {
    const off = times.flatMap((t) => { const v = value(all[c], t); return v ? [1e4 * Math.log(all[c].posted.get(t) / v)] : []; });
    const m = mean(off);
    return `${c} ${Math.sqrt(mean(off.map((x) => (x - m) ** 2))).toFixed(1)}`;
  }).join("   ")}`);
}

// Every ten minutes, as quick rounds go. They don't overlap, but neighbours still share prices.
const ends = times.filter((t) => t % 600 === 0);
const luck = Math.round(100 / Math.sqrt(ends.length));
/** One line of results. @param {string} label @param {(b: any, t: number) => boolean | undefined} call */
const report = (label, call) => console.log(`  ${label.padEnd(50)}${share(coins.map((c) => ends.map((t) => call(all[c], t))))}`);
console.log(`\n${ends.length} rounds on each coin. How often a bet made as betting closes is right (tossing a coin: 50%, give or take ${luck}):`);

console.log("\nA line set at the opening, 15 minutes before the result. This was the rule at first, closing 2 minutes before it:");
const over = (b, t) => side(b.posted.get(t), b.posted.get(t - 900));
report("closing 2 min before it, following Reflector", (b, t) => right(side(b.posted.get(t - 300), b.posted.get(t - 900)), over(b, t)));
for (const early of [2, 5, 10]) {
  report(`closing ${early} min before it, with a live price`, (b, t) => {
    const now = t - early * MIN;
    return right(side(b.guess(t, now) * b.scale(now), b.posted.get(t - 900)), over(b, t));
  });
}

console.log("\nA line set after closing, 10 minutes before the result. The contract now insists on 5 minutes or more:");
const up = (b, t) => side(b.posted.get(t), b.posted.get(t - 600));
for (const gap of [0, 1, 2, 3, 4]) {
  // The result will be near the price now, and the line near what is already in its five minutes.
  report(`closing ${gap} min before the line, with a live price`, (b, t) => {
    const now = t - 600 - gap * MIN;
    return right(side(b.price(now), b.guess(t - 600, now)), up(b, t));
  });
}
for (const gap of [5, 10]) {
  // Nothing in the line has happened yet, so all that is left is to follow the way the price was moving.
  for (const back of [1, 5, 30]) {
    report(`closing ${gap} min before, following the last ${back} min`, (b, t) => {
      const now = t - 600 - gap * MIN;
      return right(side(b.price(now), b.price(now - back * MIN)), up(b, t));
    });
  }
}
