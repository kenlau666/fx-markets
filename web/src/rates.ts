// The last 24 hours of prices, read straight from Reflector's storage on Stellar mainnet.
// This is for show: markets settle on the copy of these prices on testnet (see README).
import { MAINNET, RESOLUTION, oracleFor, pricesIn, read, rpcServer, toRate, u64 } from "@fx-markets/client";
import { Address, scValToNative, xdr } from "@stellar/stellar-sdk";
import { CURRENCIES } from "./config";

export interface Point {
  at: number;
  rate: number;
}
/** Points per currency, oldest first. */
export type History = Record<string, Point[]>;

const PERIODS = (24 * 3600) / RESOLUTION;
const PER_REQUEST = 200; // the RPC limit
const server = rpcServer(MAINNET);

/** What has been read of one oracle: its asset codes, and the prices it posted for each period. */
interface Known {
  assets?: string[];
  periods: Map<number, Record<string, bigint>>;
}
const known = new Map<string, Known>();

export async function loadHistory(): Promise<History> {
  const codes = Object.keys(CURRENCIES);
  const oracles = [...new Set(codes.map(oracleFor))];
  // If one can't be read, the other's charts should still show.
  const loaded = await Promise.allSettled(oracles.map((o) => loadFrom(o, codes.filter((c) => oracleFor(c) === o))));
  const ok = loaded.flatMap((l) => (l.status === "fulfilled" ? [l.value] : []));
  if (!ok.length) throw (loaded[0] as PromiseRejectedResult).reason;
  return Object.assign({}, ...ok);
}

async function loadFrom(oracle: string, wantedCodes: string[]): Promise<History> {
  if (!known.has(oracle)) known.set(oracle, { periods: new Map() });
  const about = known.get(oracle)!;
  const { periods } = about;
  const codes = (about.assets ??= (await read(MAINNET, oracle, "assets")).map((a: [string, string]) => a[1]) as string[]);
  const newest = Math.floor(Date.now() / 1000 / RESOLUTION) * RESOLUTION;
  const wanted = Array.from({ length: PERIODS }, (_, i) => newest - (PERIODS - 1 - i) * RESOLUTION);
  const missing = wanted.filter((at) => !periods.has(at));
  for (let i = 0; i < missing.length; i += PER_REQUEST) {
    const { entries } = await server.getLedgerEntries(...missing.slice(i, i + PER_REQUEST).map((at) => periodKey(oracle, at)));
    for (const { val } of entries) {
      if (val.type !== "contractData") continue;
      periods.set(Number(scValToNative(val.contractData.key)) / 1000, pricesIn(scValToNative(val.contractData.val), codes));
    }
  }
  return Object.fromEntries(
    wantedCodes.map((code) => {
      return [code, wanted.flatMap((at) => {
        const price = periods.get(at)?.[code];
        return price ? [{ at, rate: toRate(price, code) }] : [];
      })];
    }),
  );
}

/** Reflector stores one entry per period, keyed by its time in milliseconds. */
const periodKey = (oracle: string, at: number) =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(oracle).toScAddress(),
      key: u64(at * 1000),
      durability: xdr.ContractDataDurability.temporary,
    }),
  );
