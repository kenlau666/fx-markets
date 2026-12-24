import { type Market, toRate } from "@fx-markets/client";
import type { ReactNode } from "react";
import type { Activity } from "./activity";
import { KEEPER, txUrl } from "./config";
import { ago, dollars, rate } from "./format";
import { wordFor } from "./market";
import { nameOf } from "./Pool";

const SHOWN = 8;

interface Entry extends Activity {
  /** How many house bets in a row this line stands for. */
  count: number;
}

/** The latest events from the contract. The house bets on many markets at once, so those share a line. */
export function ActivityFeed({ activity, markets, me, now }: {
  activity: Activity[]; markets: Map<number, Market>; me: string | null; now: number;
}) {
  const entries: Entry[] = [];
  for (const a of activity) {
    const previous = entries.at(-1);
    if (previous && isHouseBet(a) && isHouseBet(previous)) {
      previous.count++;
      previous.amount! += a.amount!;
    } else entries.push({ ...a, count: 1 });
  }
  if (!entries.length) return null;
  return (
    <section className="activity" aria-label="Latest on the chain">
      <h2>Latest on the chain</h2>
      <ul>
        {entries.slice(0, SHOWN).map((e) => (
          <li key={e.id}>
            <span>{sentence(e, markets.get(e.marketId), me)}</span>
            <a href={txUrl(e.hash)} target="_blank" rel="noreferrer" aria-label={`Transaction, ${ago(now - e.at)}`}>{ago(now - e.at)}</a>
          </li>
        ))}
      </ul>
    </section>
  );
}

const isHouseBet = (a: Activity) => a.kind === "bet_placed" && a.user === KEEPER;

function sentence(e: Entry, m: Market | undefined, me: string | null): ReactNode {
  const pair = m ? `USD/${m.currency}` : `market ${e.marketId}`;
  const who = <strong>{e.user && nameOf(e.user, me)}</strong>;
  switch (e.kind) {
    case "bet_placed":
      return e.count > 1
        ? <>{who} sealed {e.count} bets, {dollars(e.amount!)} in all</>
        : <>{who} sealed {dollars(e.amount!)} on {pair}</>;
    case "opened":
      return <>A {dollars(e.amount!)} seal opened on {pair}: <Side side={e.side} /></>;
    case "settled":
      if (e.side === "Void") return <>{pair} was called off, stakes go back</>;
      return <>{pair} settled <Side side={e.side} /> {m && rate(toRate(m.strike))}</>;
    case "paid":
      return <>{who} {e.user === me ? "were" : "was"} paid {dollars(e.amount!)} on {pair}</>;
  }
}

const Side = ({ side }: { side: Activity["side"] }) =>
  side && side !== "Void" ? <strong className={`word ${side}`}>{wordFor(side)}</strong> : null;
