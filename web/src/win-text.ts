import { type Bet, type Market, payoutOf, toRate } from "@fx-markets/client";
import { dollars, rate } from "./format.ts";
import { wordFor } from "./world.ts";

/**
 * What to say about a win, or null if there is none to share. It goes by the pick on the chain,
 * not the one this browser remembers, so a pick can't get out this way while it is sealed.
 */
export function winInWords(m: Market, bet: Pick<Bet, "pick" | "stake">, feeBps: number): string | null {
  if (!bet.pick || bet.pick !== m.outcome) return null;
  const won = payoutOf(m, bet, feeBps) - bet.stake;
  return won > 0n
    ? `I called USD/${m.currency} ${wordFor(bet.pick)} ${rate(toRate(m.strike))} on fx-markets and won ${dollars(won)} in test money. My pick was sealed until betting closed.`
    : null;
}
