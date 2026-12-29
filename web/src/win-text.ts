import { type Bet, type Market, lineComesLater, pairOf, placeOf } from "@fx-markets/client";
import { dollars, rate } from "./format.ts";
import { lineOf, netOf, onBothSides, wayOf } from "./words.ts";

/**
 * What to say about a win, or null if there is none to share. It goes by the picks on the chain,
 * not the ones this browser remembers, so a pick can't get out this way while it is sealed.
 * @param bets All of the account's bets on that market. Backing both sides calls nothing.
 */
export function winInWords(m: Market, bets: Pick<Bet, "pick" | "stake">[], feeBps: number): string | null {
  const [pick, won, line] = [bets[0]?.pick, netOf(m, bets, feeBps), lineOf(m)];
  if (!pick || pick !== m.outcome || onBothSides(bets) || line === null || won === null || won <= 0n) return null;
  const call = `${pairOf(m.currency)} ${wayOf(m, placeOf(pick, m.currency))}${lineComesLater(m) ? "" : ` ${rate(line)}`}`;
  return `I called ${call} on fx-markets and won ${dollars(won)} in test money. My pick was sealed until betting closed.`;
}
