// The last 24 hours of FX prices, read straight from Reflector's storage on Stellar mainnet.
// This is for show: markets settle on the copy of these prices on testnet (see README).
import { MAINNET, RESOLUTION, read, toRate, u64 } from "@fx-markets/client";
import { Address, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { CURRENCIES } from "./config";

export interface Point {
  at: number;
  rate: number;
}
/** Points per currency, oldest first. */
export type History = Record<string, Point[]>;

const PERIODS = (24 * 3600) / RESOLUTION;
const PER_REQUEST = 200; // the RPC limit
const server = new rpc.Server(MAINNET.rpcUrl);

let assets: string[] | undefined;
/** Every price Reflector posted for one period, in the order of `assets`. */
const periods = new Map<number, bigint[]>();

export async function loadHistory(): Promise<History> {
  const codes = (assets ??= (await read(MAINNET, MAINNET.oracle, "assets")).map((a: [string, string]) => a[1]) as string[]);
  const newest = Math.floor(Date.now() / 1000 / RESOLUTION) * RESOLUTION;
  const wanted = Array.from({ length: PERIODS }, (_, i) => newest - (PERIODS - 1 - i) * RESOLUTION);
  const missing = wanted.filter((at) => !periods.has(at));
  for (let i = 0; i < missing.length; i += PER_REQUEST) {
    const { entries } = await server.getLedgerEntries(...missing.slice(i, i + PER_REQUEST).map(periodKey));
    for (const { val } of entries) {
      if (val.type !== "contractData") continue;
      const { prices } = scValToNative(val.contractData.val);
      // Reflector leaves out assets it has no price for, so a short list can't be matched up.
      if (prices.length !== codes.length) continue;
      periods.set(Number(scValToNative(val.contractData.key)) / 1000, prices.map(BigInt));
    }
  }
  return Object.fromEntries(
    Object.keys(CURRENCIES).map((code) => {
      const i = codes.indexOf(code);
      return [code, wanted.flatMap((at) => {
        const price = periods.get(at)?.[i];
        return price ? [{ at, rate: toRate(price) }] : [];
      })];
    }),
  );
}

/** Reflector stores one entry per period, keyed by its time in milliseconds. */
const periodKey = (at: number) =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(MAINNET.oracle).toScAddress(),
      key: u64(at * 1000),
      durability: xdr.ContractDataDurability.temporary,
    }),
  );
