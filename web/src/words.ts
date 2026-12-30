// What a market asks, and what its two sides are called. On the first contract every market has
// a line from the start, and people bet above or below it. On the new one the line is the price
// at a time after betting closes, so the question is whether the price goes up or down from there.
import { type Bet, type Market, type Place, lineComesLater, pairOf, payoutOf, placeOf, settleRate, strikeRate } from "@fx-markets/client";
import { change, clock, day, dayTime, rate } from "./format.ts";

type Asked = Pick<Market, "currency" | "strike" | "lineAt">;

/** The rate that decides, or null while there is none yet. */
export const lineOf = (m: Asked): number | null => (m.strike > 0n ? strikeRate(m) : null);

/** A side's name: "Up" or "Down", or "Above" or "Below" a line. */
export function labelOf(m: Asked, place: Place): string {
  if (lineComesLater(m)) return place === "above" ? "Up" : "Down";
  return place === "above" ? "Above" : "Below";
}

/** The same in the middle of a sentence: you picked Up, you picked above. */
export const sideOf = (m: Asked, place: Place) => (lineComesLater(m) ? labelOf(m, place) : place);

/** Which way it went, or is: up, down, above, below. */
export const wayOf = (m: Asked, place: Place) => labelOf(m, place).toLowerCase();

/** "Up or down", "Above or below" */
export const bothSides = (m: Asked) => `${labelOf(m, "above")} or ${wayOf(m, "below")}`;

export const question = (m: Asked) =>
  lineComesLater(m) ? `${pairOf(m.currency)} up or down?` : `${pairOf(m.currency)} above or below ${rate(strikeRate(m))}?`;

/** What the rate has to do, and when: "Wed 30 Dec, 06:00 to 12:00 UTC", or just when it ends. */
export function whenOf(m: Pick<Market, "lineAt" | "settleAt">): string {
  if (!lineComesLater(m)) return dayTime(m.settleAt);
  const from = m.lineAt!;
  return `${day(from)}, ${clock(from)} to ${day(from) === day(m.settleAt) ? "" : `${day(m.settleAt)}, `}${clock(m.settleAt)} UTC`;
}

/** Where it ended, once it has: "It went up, from 5.65 to 5.66", "It ended above, at 5.66". Null if no price came. */
export function endedOf(m: Market, subject = "It"): string | null {
  const line = lineOf(m);
  if (m.settlePrice === 0n || line === null) return null;
  const price = rate(settleRate(m), line);
  const later = lineComesLater(m);
  if (m.outcome === "Void") return later ? `${subject} ended where it started, at ${price}` : `${subject} ended on the line, at ${price}`;
  if (m.outcome === "Pending") return null;
  const way = wayOf(m, placeOf(m.outcome, m.currency));
  return later ? `${subject} went ${way}, from ${rate(line)} to ${price}` : `${subject} ended ${way}, at ${price}`;
}

/** What an account's bets on one market came to in all, or null while a pick or the result isn't known. */
export function netOf(m: Market, bets: Pick<Bet, "stake" | "pick">[], feeBps: number): bigint | null {
  if (m.outcome === "Pending" || (m.outcome !== "Void" && bets.some((b) => !b.pick))) return null;
  return bets.reduce((n, b) => n + payoutOf(m, b, feeBps) - b.stake, 0n);
}

/** Did these bets back both sides, so that what one of them won says little? */
export const onBothSides = (bets: Pick<Bet, "pick">[]) => new Set(bets.flatMap((b) => b.pick ?? [])).size > 1;

/** For someone who won on one side what they lost on the other, or null if there is nothing to add. */
export function inAll(m: Market, bets: Pick<Bet, "stake" | "pick">[], feeBps: number): string | null {
  const net = onBothSides(bets) && m.outcome !== "Void" ? netOf(m, bets, feeBps) : null;
  return net === null ? null : `You bet on both sides here: ${change(net)} in all.`;
}

/** The side of the line a rate is on, or null if it is on neither or there is no line. */
export function placeFrom(m: Asked, value: number): Place | null {
  const line = lineOf(m);
  return line === null || value === line ? null : value >= line ? "above" : "below";
}
