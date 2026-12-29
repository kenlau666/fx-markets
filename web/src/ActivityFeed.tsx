import { type Market, lineComesLater, pairOf, placeOf } from "@fx-markets/client";
import type { ReactNode } from "react";
import type { Activity } from "./activity";
import { KEEPER, txUrl } from "./config";
import { ago, dollars, rate } from "./format";
import { nameOf } from "./Pool";
import { lineOf, wayOf } from "./words";

const LISTED = 7;
const IN_TICKER = 12;
const SECONDS_EACH = 5;

interface Entry extends Activity {
  /** How many house bets in a row this line stands for. */
  count: number;
}
interface Props {
  activity: Activity[];
  markets: Map<number, Market>;
  me: string | null;
  now: number;
}

/** The house bets on many markets at once, so those share a line. */
function entriesOf(activity: Activity[]): Entry[] {
  const entries: Entry[] = [];
  for (const a of activity) {
    const previous = entries.at(-1);
    if (previous && isHouseBet(a) && isHouseBet(previous)) {
      previous.count++;
      previous.amount! += a.amount!;
    } else entries.push({ ...a, count: 1 });
  }
  return entries;
}

/** The latest events from the contract, running past. The list further down has the same ones, with links. */
export function Ticker({ activity, markets, me, now }: Props) {
  const entries = entriesOf(activity).slice(0, IN_TICKER);
  if (entries.length < 4) return <div className="ticker" />;
  const lap = (
    <ul>
      {entries.map((e) => (
        <li key={e.id}>
          {/* The House's bets on many markets share a line, so that one leads to them all. */}
          <a href={e.count > 1 ? "#" : `#market-${e.marketId}`} tabIndex={-1}>{sentence(e, markets.get(e.marketId), me)} <small>{ago(now - e.at)}</small></a>
        </li>
      ))}
    </ul>
  );
  return (
    <div className="ticker" aria-hidden="true">
      <div style={{ animationDuration: `${entries.length * SECONDS_EACH}s` }}>{lap}{lap}</div>
    </div>
  );
}

export function ActivityFeed({ activity, markets, me, now }: Props) {
  const entries = entriesOf(activity).slice(0, LISTED);
  if (!entries.length) return null;
  return (
    <section className="activity" aria-label="Latest on the chain">
      <h2>Latest on the chain</h2>
      <ul>
        {entries.map((e) => (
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
  const pair = m ? pairOf(m.currency) : `market ${e.marketId}`;
  const who = <strong>{e.user && nameOf(e.user, me)}</strong>;
  switch (e.kind) {
    case "bet_placed":
      return e.count > 1
        ? <>{who} sealed {e.count} bets, {dollars(e.amount!)} in all</>
        : <>{who} sealed {dollars(e.amount!)} on {pair}</>;
    case "opened":
      return <>A {dollars(e.amount!)} seal opened on {pair}: <Ended side={e.side} market={m} /></>;
    case "settled":
      if (e.side === "Void") return <>{pair} was called off, stakes go back</>;
      if (!m) return <>{pair} settled</>;
      return <>{pair} {lineComesLater(m) ? "went" : "settled"} <Ended side={e.side} market={m} /> {lineComesLater(m) ? "from " : ""}{lineOf(m) && rate(lineOf(m)!)}</>;
    case "paid":
      return <>{who} {e.user === me ? "were" : "was"} paid {dollars(e.amount!)} on {pair}</>;
  }
}

function Ended({ side, market }: { side: Activity["side"]; market?: Market }) {
  if (!side || side === "Void" || !market) return null;
  const place = placeOf(side, market.currency);
  return <strong className={`word ${place}`}>{wayOf(market, place)}</strong>;
}
