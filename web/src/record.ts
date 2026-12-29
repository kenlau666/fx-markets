// An account's track record, from what anyone can read on the chain. Nothing here touches the
// network, or knows more than a stranger does: a pick this browser remembers must never get in.
import { type Bet, type Market, SEAL_MARGIN, claimsOpen, isQuick, payoutOf, sideAt } from "@fx-markets/client";

/**
 * How one market went for the account. Several bets on a market count as one result, so that
 * splitting a stake can't turn one good guess into ten.
 */
export interface Round {
  market: Market;
  /** Everything the account staked on it. */
  stake: bigint;
  /** What is known about which way it went. Bets still under seal are in none of these. */
  above: bigint;
  below: bigint;
  /** Stakes whose picks aren't open on the chain: sealed for now, or for good if the seal held no pick. */
  unopened: bigint;
  result: "undecided" | "won" | "lost" | "refunded";
  /** What came back less the stake, whether it has been collected yet or not. 0 until decided. */
  profit: bigint;
}

export interface Score {
  won: number;
  lost: number;
  refunded: number;
  undecided: number;
  /** Staked on the markets won or lost. */
  staked: bigint;
  profit: bigint;
}

export interface TrackRecord {
  /** Markets our keeper runs, latest first. */
  rounds: Round[];
  /** The longer markets. This is the record. */
  longer: Score;
  /**
   * Quick markets, kept apart. One settles every ten minutes, and the side the rate is on just
   * before betting closes usually wins, so a bot can win dozens a day with no view at all.
   */
  quick: Score;
  /**
   * Bets left out, because our keeper didn't open the market. Anyone can open one, this
   * account's owner included, and choose a line that is as good as decided.
   */
  elsewhere: number;
}

/** @param ours Does our keeper run this market? */
export function trackRecord(
  bets: Bet[], markets: Map<number, Market>, ours: (id: number) => boolean, now: number, feeBps: number,
): TrackRecord {
  const known = bets.filter((b) => markets.has(b.marketId));
  const counted = known.filter((b) => ours(b.marketId));
  const rounds = [...new Set(counted.map((b) => b.marketId))]
    .map((id) => roundOf(markets.get(id)!, counted.filter((b) => b.marketId === id), now, feeBps))
    .sort((a, b) => b.market.settleAt - a.market.settleAt || b.market.id - a.market.id);
  return {
    rounds,
    longer: scoreOf(rounds.filter((r) => !isQuick(r.market))),
    quick: scoreOf(rounds.filter((r) => isQuick(r.market))),
    elsewhere: known.length - counted.length,
  };
}

function scoreOf(rounds: Round[]): Score {
  const decided = rounds.filter((r) => r.result === "won" || r.result === "lost");
  const count = (result: Round["result"]) => rounds.filter((r) => r.result === result).length;
  return {
    won: count("won"), lost: count("lost"), refunded: count("refunded"), undecided: count("undecided"),
    staked: sum(decided, (r) => r.stake), profit: sum(decided, (r) => r.profit),
  };
}

function roundOf(market: Market, bets: Bet[], now: number, feeBps: number): Round {
  const round = {
    market,
    stake: sum(bets, (b) => b.stake),
    above: sum(bets.filter((b) => b.pick === sideAt("above", market.currency)), (b) => b.stake),
    below: sum(bets.filter((b) => b.pick === sideAt("below", market.currency)), (b) => b.stake),
    unopened: sum(bets.filter((b) => !b.pick), (b) => b.stake),
  };
  if (market.outcome === "Pending" || !claimsOpen(market, now)) return { ...round, result: "undecided", profit: 0n };
  const winners = market.outcome === "Stronger" ? market.stronger : market.outcome === "Weaker" ? market.weaker : 0n;
  if (winners === 0n) return { ...round, result: "refunded", profit: 0n }; // a tie, no price, or nobody was right
  const profit = sum(bets, (b) => payoutOf(market, b, feeBps)) - round.stake;
  // Being right when nobody was wrong wins nothing, but it is still being right.
  const right = profit > 0n || bets.every((b) => b.pick === market.outcome);
  return { ...round, result: right ? "won" : "lost", profit };
}

/** Is a pick here still under seal, so that nobody can look it up? */
export const isSealed = (r: Round, now: number) => r.unopened > 0n && now < r.market.closeAt + SEAL_MARGIN;

/**
 * The latest `limit` of an account's bets, which come oldest first.
 * `latest` is how many that is, if older ones are left out.
 */
export function latestBets(bets: Bet[], limit: number): { bets: Bet[]; latest?: number } {
  return bets.length > limit ? { bets: bets.slice(-limit), latest: limit } : { bets };
}

const sum = <T>(items: T[], of: (item: T) => bigint) => items.reduce((n, i) => n + of(i), 0n);
