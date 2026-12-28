// Which markets are ours. Anyone can open one, and the contract doesn't say who did, but our
// keeper bets only on markets it opened itself.
import type { Bet, Market } from "@fx-markets/client";

export interface HouseMoney {
  /** Markets the house is known to have bet on. */
  markets: Set<number>;
  /** How many of a market's first bets were read without finding one of the house's. */
  read: Map<number, number>;
}

type Ref = { marketId: number; id: number };

/** The house bets as soon as it opens a market, so its bets are almost always among these. */
const FIRST_BETS = 6;
/**
 * Someone quick could get a few in before it. This many would take them several ledgers,
 * and is still one request, so a market stuffed with bets can't slow the page down much.
 */
const MOST_BETS = 200;

/** Look for the house's bets in these markets, and add what is found to `known`. No bet is read twice. */
export async function findHouseMoney(
  markets: Pick<Market, "id" | "bets">[], known: HouseMoney, house: string, load: (refs: Ref[]) => Promise<Pick<Bet, "marketId" | "user">[]>,
) {
  for (const upTo of [FIRST_BETS, MOST_BETS]) {
    const some = markets.flatMap((m) => {
      const [from, to] = [known.read.get(m.id) ?? 0, Math.min(m.bets, upTo)];
      return known.markets.has(m.id) || from >= to ? [] : [{ id: m.id, from, to }];
    });
    if (!some.length) continue;
    const bets = await load(some.flatMap(({ id, from, to }) => Array.from({ length: to - from }, (_, i) => ({ marketId: id, id: from + i }))));
    for (const b of bets) if (b.user === house) known.markets.add(b.marketId);
    for (const { id, from, to } of some) {
      // A server that is a moment behind may not have the newest bets yet. Then look again next time.
      if (bets.filter((b) => b.marketId === id).length === to - from) known.read.set(id, to);
    }
  }
}
