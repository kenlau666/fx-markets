// The cover contract's types: encoding series terms and reading its storage.
import { xdr } from "@stellar/stellar-sdk";
import { TESTNET, address, i128, readEntries, symbol, u32, u64 } from "./stellar.mjs";

/** Token units in 1 TUSD. */
export const UNIT = 10_000_000n;
/** `settle` waits this long after `settle_at` (SETTLE_DELAY in the contract). */
export const SETTLE_DELAY = 600;
/** A series without enough prices is void after this long (VOID_AFTER). */
export const VOID_AFTER = 6 * 3600;
/** Seconds per oracle period. */
export const RESOLUTION = 300;

/** Error codes of the cover contract, as sentences for people. */
export const COVER_ERRORS = {
  1: "The contract refused these terms.",
  2: "That cover does not exist.",
  3: "That offer does not exist.",
  4: "Trading has closed for this cover.",
  5: "Someone else bought these first. Fewer contracts are left than you asked for.",
  6: "You can't buy from your own offer.",
  7: "This cover already has the most offers it can hold.",
  8: "Every contract in this offer is sold, so there is nothing to cancel.",
  9: "The settlement price isn't ready yet.",
  10: "This cover has already settled.",
  11: "This cover hasn't settled yet.",
  12: "This account holds no cover from that offer.",
  13: "This cover didn't pay out, so there is nothing to claim.",
  14: "This was already paid.",
};

/**
 * @typedef {object} SeriesTerms
 * @property {string} currency
 * @property {bigint} strike     Oracle units: USD per 1 unit of the currency, 14 decimals.
 * @property {bigint} payout     Token units per contract.
 * @property {number} closeAt    Unix seconds.
 * @property {number} settleAt   Unix seconds, a multiple of RESOLUTION.
 * @property {number} records    Oracle periods averaged.
 * @property {number} minRecords Fewest periods needed to settle.
 */

/**
 * @typedef {SeriesTerms & {
 *   id: number, paysIf: "Above" | "Below",
 *   outcome: "Pending" | "Triggered" | "NotTriggered" | "Void",
 *   settlePrice: bigint, offers: Offer[]
 * }} Series
 */

/**
 * @typedef {object} Offer
 * @property {number} id
 * @property {number} seriesId
 * @property {string} seller
 * @property {bigint} premium
 * @property {number} quantity
 * @property {number} sold
 * @property {boolean} withdrawn
 */

/**
 * Terms for "pays if USD/CUR falls below the strike rate". The oracle quotes USD
 * per unit of the currency, so that is a price *above* the strike.
 * @param {SeriesTerms} t
 */
export function seriesParams(t) {
  /** @type {Record<string, xdr.ScVal>} */
  const fields = {
    currency: symbol(t.currency),
    strike: i128(t.strike),
    pays_if: xdr.ScVal.scvVec([symbol("Above")]),
    payout: i128(t.payout),
    close_at: u64(t.closeAt),
    settle_at: u64(t.settleAt),
    twap_records: u32(t.records),
    min_records: u32(t.minRecords),
  };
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
 * Load series with their offers.
 * @param {string} cover Contract ID.
 * @param {number[]} ids
 * @returns {Promise<Series[]>}
 */
export async function loadSeries(cover, ids) {
  const raw = await readEntries(TESTNET, cover, [
    ...ids.map((id) => key("Series", u64(id))),
    ...ids.map((id) => key("SeriesOffers", u64(id))),
  ]);
  /** @type {number[][]} */
  const offerIds = ids.map((_, i) => (raw[ids.length + i] ?? []).map(Number));
  const offers = new Map((await loadOffers(cover, offerIds.flat())).map((o) => [o.id, o]));
  return ids.flatMap((id, i) => {
    const s = raw[i];
    if (!s) return [];
    const p = s.params;
    return {
      id,
      currency: String(p.currency),
      strike: BigInt(p.strike),
      paysIf: p.pays_if[0],
      payout: BigInt(p.payout),
      closeAt: Number(p.close_at),
      settleAt: Number(p.settle_at),
      records: p.twap_records,
      minRecords: p.min_records,
      outcome: s.outcome[0],
      settlePrice: BigInt(s.settle_price),
      offers: offerIds[i].flatMap((o) => offers.get(o) ?? []),
    };
  });
}

/**
 * @param {string} cover
 * @param {number[]} ids
 * @returns {Promise<Offer[]>}
 */
export async function loadOffers(cover, ids) {
  const raw = await readEntries(TESTNET, cover, ids.map((id) => key("Offer", u64(id))));
  return raw.flatMap((o, i) =>
    o
      ? {
          id: ids[i],
          seriesId: Number(o.series_id),
          seller: o.seller,
          premium: BigInt(o.premium),
          quantity: o.quantity,
          sold: o.sold,
          withdrawn: o.withdrawn,
        }
      : [],
  );
}

/**
 * Everything one buyer holds: offer ID, contracts, and whether it was paid.
 * @param {string} cover
 * @param {string} buyer
 * @returns {Promise<{ offerId: number, quantity: number, paid: boolean }[]>}
 */
export async function loadCovers(cover, buyer) {
  const who = address(buyer);
  const [ids] = await readEntries(TESTNET, cover, [key("CoversOf", who)]);
  /** @type {number[]} */
  const offerIds = (ids ?? []).map(Number);
  const raw = await readEntries(TESTNET, cover, offerIds.map((id) => key("Cover", u64(id), who)));
  return raw.flatMap((c, i) => (c ? { offerId: offerIds[i], quantity: c.quantity, paid: c.paid } : []));
}
