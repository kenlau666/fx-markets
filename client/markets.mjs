// The markets contract: encoding its arguments, reading its storage, working out payouts.
import { xdr } from "@stellar/stellar-sdk";
import { CHANGED_NOTHING, TESTNET, address, i128, invoke, invokeWithSpare, read, readEntries, sendAgain, symbol, u32, u64 } from "./stellar.mjs";
import { Buffer } from "buffer";
import { openSeal, sealPick } from "./seal.mjs";

/** @import { Side } from "./seal.mjs" */
/** @import { TxError } from "./stellar.mjs" */
/** @import { Signer } from "./stellar.mjs" */

/** Token units in 1 TUSD. */
export const UNIT = 10_000_000n;
/** Seconds per oracle period. */
export const RESOLUTION = 300;
// These mirror the contract's constants.
export const SETTLE_DELAY = 600;
export const VOID_AFTER = 6 * 3600;
export const OPEN_WINDOW = 24 * 3600;

/**
 * How many of the newest markets to look through for ones that still matter. The longest
 * runs for up to ten days, and about 150 are opened on a trading day.
 */
export const RECENT_MARKETS = 2000;

/** Error codes of the markets contract, as sentences for people. */
export const MARKET_ERRORS = /** @type {Record<number, string>} */ ({
  102: "The contract refused these terms.",
  103: "That market does not exist.",
  104: "That bet does not exist.",
  105: "Betting has closed on this market.",
  106: "That stake is below the minimum.",
  107: "The sealed pick is missing or too long.",
  108: "Picks stay sealed until betting closes.",
  109: "This pick is already open.",
  110: "That is not the pick that was bet.",
  111: "It is too late to open this pick.",
  112: "That price isn't ready yet.",
  113: "This market has already settled.",
  114: "This market hasn't settled yet.",
  115: "Some picks are still being opened. Payouts start when they all are.",
  116: "This bet lost, so there is nothing to claim.",
  117: "This bet was already paid.",
  118: "The line is already set.",
});

/**
 * @typedef {object} Terms
 * @property {string} currency
 * @property {bigint} strike     The line, in oracle units: USD per 1 unit of the currency, 14 decimals.
 *                               0 while a market with `lineAt` still waits for it.
 * @property {number | null} [lineAt] Unix seconds: the oracle's price then, after betting closes, is the
 *                               line. Null if the strike is. Missing on the first contract, which only has strikes.
 * @property {number} closeAt    Unix seconds.
 * @property {number} settleAt   Unix seconds, a multiple of RESOLUTION.
 * @property {number} records    Oracle periods averaged.
 * @property {number} minRecords Fewest periods needed to settle.
 */

/**
 * @typedef {Terms & {
 *   id: number, outcome: "Pending" | Side | "Void", pool: bigint, bets: number,
 *   opened: number, stronger: bigint, weaker: bigint, settlePrice: bigint, recordsUsed: number, settledAt: number
 * }} Market
 */

/**
 * @typedef {object} Bet
 * @property {number} marketId
 * @property {number} id
 * @property {string} user
 * @property {bigint} stake
 * @property {string} commitment The hash of the pick, in hex. No two bets share one.
 * @property {Uint8Array} sealed
 * @property {Side} [pick]       Undefined until opened.
 * @property {boolean} paid
 */

/** @param {Terms} t */
export function marketParams(t) {
  /** @type {Record<string, xdr.ScVal>} */
  const fields = {
    currency: symbol(t.currency),
    strike: i128(t.strike),
    close_at: u64(t.closeAt),
    settle_at: u64(t.settleAt),
    twap_records: u32(t.records),
    min_records: u32(t.minRecords),
  };
  if (t.lineAt !== undefined) fields.line_at = t.lineAt === null ? xdr.ScVal.scvVoid() : u64(t.lineAt);
  // A struct is encoded as a map whose keys must be in byte order.
  return xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((k) => new xdr.ScMapEntry({ key: symbol(k), val: fields[k] })),
  );
}

/** @param {string} variant @param {...xdr.ScVal} args */
const key = (variant, ...args) => xdr.ScVal.scvVec([symbol(variant), ...args]);

/**
 * @param {string} contract
 * @param {number[]} ids
 * @returns {Promise<Market[]>}
 */
export async function loadMarkets(contract, ids) {
  const raw = await readEntries(TESTNET, contract, ids.map((id) => key("Market", u64(id))));
  return raw.flatMap((m, i) =>
    m
      ? {
          id: ids[i],
          currency: String(m.params.currency),
          strike: BigInt(m.line ?? m.params.strike),
          lineAt: m.params.line_at === undefined || m.params.line_at === null ? m.params.line_at : Number(m.params.line_at),
          closeAt: Number(m.params.close_at),
          settleAt: Number(m.params.settle_at),
          records: m.params.twap_records,
          minRecords: m.params.min_records,
          outcome: m.outcome[0],
          pool: BigInt(m.pool),
          bets: m.bets,
          opened: m.opened,
          stronger: BigInt(m.stronger),
          weaker: BigInt(m.weaker),
          settlePrice: BigInt(m.settle_price),
          recordsUsed: m.records_used,
          settledAt: Number(m.settled_at),
        }
      : [],
  );
}

/**
 * @param {string} contract
 * @param {{ marketId: number, id: number }[]} refs
 * @returns {Promise<Bet[]>}
 */
export async function loadBets(contract, refs) {
  const raw = await readEntries(TESTNET, contract, refs.map((r) => key("Bet", u64(r.marketId), u32(r.id))));
  return raw.flatMap((b, i) =>
    b
      ? {
          ...refs[i],
          user: b.user,
          stake: BigInt(b.stake),
          commitment: Buffer.from(b.commitment).toString("hex"),
          sealed: new Uint8Array(b.sealed),
          pick: b.pick[0]?.[0],
          paid: b.paid,
        }
      : [],
  );
}

/** Every bet in a market. @param {string} contract @param {Market} m */
export const loadMarketBets = (contract, m) =>
  loadBets(contract, Array.from({ length: m.bets }, (_, id) => ({ marketId: m.id, id })));

/**
 * A user's latest bets, oldest first.
 * @param {string} contract @param {string} user @param {number} [limit]
 */
export async function loadUserBets(contract, user, limit = 300) {
  const who = address(user);
  const [count = 0] = await readEntries(TESTNET, contract, [key("UserBets", who)]);
  const first = Math.max(0, count - limit);
  const refs = await readEntries(
    TESTNET, contract, Array.from({ length: count - first }, (_, i) => key("UserBet", who, u32(first + i))),
  );
  return loadBets(
    contract, refs.flatMap((r) => (r ? { marketId: Number(r.market_id), id: r.bet_id } : [])),
  );
}

/**
 * Bet slots each bet reserves after the one it expects. A transaction names the storage it
 * may write before it runs, and a bet's slot is its number. So of several bets sent at
 * once, all but the first find their slot taken and need one further on. Every slot also
 * reserves room to write a bet, and a ledger has room for about 290 of those: more slots
 * would let fewer bets into each ledger.
 */
const SPARE_SLOTS = 15;
const BET_BYTES = 1000; // about 940 with our seals
const BET_TRIES = 6;

/**
 * Seal a pick and bet on it. Resolves to the bet's number in the market.
 *
 * It is sent again only when the last try certainly moved no money. A `TxError` with the
 * outcome "unknown" means the bet may be on the chain: look for its commitment there.
 * @param {string} contract
 * @param {Signer} signer
 * @param {{ id: number, closeAt: number }} market
 * @param {Side} side
 * @param {bigint} stake
 * @param {{ onSealed?: (commitment: string) => void, onRetry?: (e: TxError) => void }} [on]
 *   `onSealed` gets the bet's hash before anything is sent, so the pick can be kept with it.
 */
export async function placeBet(contract, signer, market, side, stake, on = {}) {
  const user = signer.publicKey();
  const { commitment, sealed } = await sealPick({ contract, marketId: market.id, user }, side, market.closeAt);
  on.onSealed?.(Buffer.from(commitment).toString("hex"));
  const args = [address(user), u64(market.id), i128(stake), xdr.ScVal.scvBytes(commitment), xdr.ScVal.scvBytes(sealed)];
  const spareSlots = (/** @type {number} */ betId) => ({
    keys: Array.from({ length: SPARE_SLOTS }, (_, i) => key("Bet", u64(market.id), u32(betId + 1 + i))),
    bytesEach: BET_BYTES,
  });
  return sendAgain(() => invokeWithSpare(TESTNET, contract, signer, "bet", args, spareSlots), {
    after: CHANGED_NOTHING, tries: BET_TRIES, onRetry: on.onRetry,
    pause: (tries) => new Promise((r) => setTimeout(r, Math.random() * 4000 * tries)), // spread them out
  });
}

/**
 * Decrypt a bet's seal and open its pick on-chain. Anyone can, once betting has closed.
 * @param {string} contract
 * @param {Signer} signer Pays the network fee.
 * @param {Bet} bet
 */
export async function openBet(contract, signer, bet) {
  const { side, salt } = await openSeal(bet.sealed);
  const { hash } = await invoke(
    TESTNET, contract, signer, "open",
    u64(bet.marketId), u32(bet.id), key(side), xdr.ScVal.scvBytes(salt),
  );
  return { side, hash };
}

/**
 * Store the oracle's price at `lineAt` as the market's line. Anyone can, from that time on.
 * @param {string} contract @param {Signer} signer Pays the network fee. @param {number} marketId
 */
export const setLine = (contract, signer, marketId) => invoke(TESTNET, contract, signer, "set_line", u64(marketId));

/** Does the market take its line from the oracle after betting closes? @param {Pick<Market, "lineAt">} m */
export const lineComesLater = (m) => typeof m.lineAt === "number";

/** Seconds after its time by which a price is normally on testnet, and what waits for it is done. */
export const PRICE_LAG = 90;

/**
 * When the contract may settle a market. The first contract, whose markets have no `lineAt`,
 * always waits; the one after it settles as soon as it has every price.
 * @param {Pick<Market, "lineAt" | "settleAt">} m
 */
export const settlesFrom = (m) => m.settleAt + (m.lineAt === undefined ? SETTLE_DELAY : 0);

/** When a market should have settled, if nothing is late. @param {Pick<Market, "lineAt" | "settleAt">} m */
export const dueAt = (m) => Math.max(settlesFrom(m), m.settleAt + PRICE_LAG);

/** Is the split final, so that claims can start? @param {Market} m @param {number} now Unix seconds. */
export const claimsOpen = (m, now) =>
  m.outcome === "Void" ||
  (m.outcome !== "Pending" && (m.opened === m.bets || now >= m.settledAt + OPEN_WINDOW));

/**
 * What a settled bet is owed, exactly as the contract works it out (0 if it lost).
 * @param {Market} m
 * @param {{ stake: bigint, pick?: Side }} bet
 * @param {number} feeBps
 */
export function payoutOf(m, bet, feeBps) {
  const winners = m.outcome === "Stronger" ? m.stronger : m.outcome === "Weaker" ? m.weaker : 0n;
  if (winners === 0n) return bet.stake; // void, or nobody won: stakes go back
  if (bet.pick !== m.outcome) return 0n;
  const winnings = ((m.pool - winners) * bet.stake) / winners;
  return bet.stake + winnings - (winnings * BigInt(feeBps)) / 10_000n;
}

/**
 * The markets contract in use, together with the one it replaced. Bets there still have to be
 * settled, paid and shown. The new one numbers its markets from `firstMarket`, above the old
 * one's, so a market's number says which contract it is on.
 * @param {{ markets: string, firstMarket?: number, previous?: { markets: string } }} deployment
 */
export function marketsOf({ markets, firstMarket = 0, previous }) {
  const contracts = [
    ...(previous ? [{ contract: previous.markets, first: 0, end: firstMarket }] : []),
    { contract: markets, first: firstMarket, end: Infinity },
  ];
  /** @param {number} marketId */
  const contractOf = (marketId) => (previous && marketId < firstMarket ? previous.markets : markets);
  /**
   * Ask each contract for what it has.
   * @template T, A
   * @param {T[]} refs @param {(ref: T) => number} idOf @param {(contract: string, refs: T[]) => Promise<A[]>} load
   */
  const fromEach = async (refs, idOf, load) =>
    (await Promise.all(contracts.map(({ contract }) => load(contract, refs.filter((r) => contractOf(idOf(r)) === contract))))).flat();
  return {
    contractOf,
    firstMarket,
    /** @param {number[]} ids */
    loadMarkets: (ids) => fromEach(ids, (id) => id, loadMarkets),
    /** @param {{ marketId: number, id: number }[]} refs */
    loadBets: (refs) => fromEach(refs, (r) => r.marketId, loadBets),
    /** @param {Market} m */
    loadMarketBets: (m) => loadMarketBets(contractOf(m.id), m),
    /** The numbers of the newest markets on each contract. */
    recentIds: async () => (await Promise.all(contracts.map(async ({ contract, first, end }) => {
      const next = Math.min(end, first + Number(await read(TESTNET, contract, "market_count")));
      const from = Math.max(first, next - RECENT_MARKETS);
      return Array.from({ length: Math.max(0, next - from) }, (_, i) => from + i);
    }))).flat(),
    /** A user's latest bets on either contract, oldest first. @param {string} user @param {number} [limit] */
    loadUserBets: async (user, limit = 300) => (await Promise.all(contracts.map(async ({ contract, end }) =>
      (await loadUserBets(contract, user, limit)).filter((b) => b.marketId < end)))).flat().slice(-limit),
  };
}
