// What happened on the markets contract in the last few hours, from its events.
import { TESTNET, type Side, rpcServer } from "@fx-markets/client";
import { type rpc, scValToNative } from "@stellar/stellar-sdk";
import { CONTRACTS } from "./config";

export interface Activity {
  id: string;
  kind: "bet_placed" | "opened" | "settled" | "paid";
  marketId: number;
  user?: string;
  amount?: bigint;
  side?: Side | "Void";
  at: number;
  hash: string;
}

const LEDGERS = 4_300; // about six hours: some 300 events with a quick market every ten minutes
const PAGE = 200;
const MAX_PAGES = 5;
const KINDS = ["bet_placed", "opened", "settled", "paid"];
const server = rpcServer(TESTNET);

/** Newest first. */
export async function loadActivity(): Promise<Activity[]> {
  const { sequence } = await server.getLatestLedger();
  const filters: rpc.Api.EventFilter[] = [{ type: "contract", contractIds: CONTRACTS }];
  const out: Activity[] = [];
  let page = await server.getEvents({ startLedger: sequence - LEDGERS, filters, limit: PAGE });
  for (let n = 1; ; n++) {
    out.push(...page.events.flatMap(parse));
    if (page.events.length < PAGE || n === MAX_PAGES) return out.reverse();
    page = await server.getEvents({ cursor: page.cursor, filters, limit: PAGE });
  }
}

function parse(e: rpc.Api.EventResponse): Activity[] {
  const [kind, marketId] = e.topic.map(scValToNative);
  if (!KINDS.includes(kind)) return [];
  const v = scValToNative(e.value);
  return [{
    id: e.id, kind, marketId: Number(marketId), user: v.user,
    amount: v.amount ?? v.stake, side: (v.side ?? v.outcome)?.[0],
    at: Date.parse(e.ledgerClosedAt) / 1000, hash: e.txHash,
  }];
}
