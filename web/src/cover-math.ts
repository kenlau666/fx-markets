// What a fall in the dollar costs someone, and what cover gives back.

export interface Situation {
  /** Dollars they will be paid. */
  dollars: number;
  /** Today's rate, units of their currency per dollar. */
  spot: number;
  /** Cover pays if the rate is below this. */
  strike: number;
  /** Dollars one contract pays. */
  payout: number;
  /** Dollars one contract costs. */
  premium: number;
}

/** Dollars of buying power lost if the rate goes from `spot` to `rate`. */
export function lossInDollars(dollars: number, spot: number, rate: number): number {
  return Math.max(0, (dollars * (spot - rate)) / rate);
}

/** The fall we suggest covering: twice as far as the strike. */
export function suggestedRate({ spot, strike }: Pick<Situation, "spot" | "strike">): number {
  return spot - 2 * Math.max(0, spot - strike);
}

/** Contracts that make up the loss at the suggested rate and their own cost (at least 1). */
export function suggestedContracts(s: Situation): number {
  return Math.max(1, Math.ceil(lossInDollars(s.dollars, s.spot, suggestedRate(s)) / (s.payout - s.premium)));
}

/** What lands in their currency at `rate`, with this many contracts bought. */
export function landed(s: Situation, rate: number, contracts: number): number {
  const pays = rate < s.strike ? contracts * s.payout : 0;
  return (s.dollars - contracts * s.premium + pays) * rate;
}
