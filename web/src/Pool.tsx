import { type Market, type Place, SEAL_MARGIN, claimsOpen, payoutOf, placeOf, sideAt } from "@fx-markets/client";
import { useEffect, useRef, useState } from "react";
import { FEE_BPS, KEEPER, accountUrl } from "./config";
import { Envelope } from "./Envelope";
import { clock, countdown, dollars } from "./format";
import { crowdOf } from "./market";
import { rememberedPick } from "./picks";
import type { ShownBet } from "./use-bets";
import type { Opening } from "./use-opening";
import { sideOf } from "./words";

const SHOWN = 12;

/** The envelopes between the two sides: everything staked, and nobody can read which way. */
export function Pool({ market: m, opening, arrived, me, now, chosen, choose }: {
  market: Market; opening: Opening; arrived: Set<number>; me: string | null; now: number; chosen: number | null; choose: (id: number | null) => void;
}) {
  const [all, setAll] = useState(false);
  const { bets, running, done, replay } = opening;
  const shown = all || running ? bets : bets.slice(0, SHOWN);
  const closed = now >= m.closeAt;
  return (
    <div className="pool">
      <h2>{dollars(m.pool)} <small>{done || now >= m.closeAt + SEAL_MARGIN ? "in the pool" : "under seal"}</small></h2>
      <ul className={`envelopes ${shown.length > 6 ? "many" : shown.length > 2 ? "some" : ""}`}>
        {shown.map((b) => (
          <li key={b.id} className={arrived.has(b.id) ? "arrived" : undefined}>
            <button aria-expanded={chosen === b.id} onClick={() => choose(chosen === b.id ? null : b.id)}>
              <Envelope state={b.side ? "open" : "sealed"} place={b.side && placeOf(b.side, m.currency)} seed={b.sealed} />
              <strong>{dollars(b.stake)}</strong> <span>{nameOf(b.user, me)}</span>
              <span className="sr">{b.side ? `picked ${sideOf(m, placeOf(b.side, m.currency))}` : "sealed pick"}</span>
              {!running && <Result market={m} bet={b} now={now} />}
            </button>
          </li>
        ))}
      </ul>
      {!bets.length && <p className="hint">{m.bets ? "Loading the sealed bets…" : closed ? "Nobody bet on this one." : "No bets yet. Yours would be the first seal."}</p>}
      {bets.length > shown.length && <button className="quiet" onClick={() => setAll(true)}>Show all {bets.length} bets</button>}
      {done && !running && <button className="quiet" onClick={replay}>Replay the opening</button>}
    </div>
  );
}

/** How the pool splits. Covered until the seals open, then it fills up from both ends. */
export function Split({ market: m, opening, now }: { market: Market; opening: Opening; now: number }) {
  const { above, below } = totalsOf(m, opening.bets);
  const keyAt = m.closeAt + SEAL_MARGIN;
  const covered = above + below === 0n;
  const share = (n: bigint) => `${(Number(n) / Math.max(1, Number(m.pool))) * 100}%`;
  return (
    <div className={`split ${covered ? "" : "open"}`}>
      {covered ? (
        <p className="split-cover">
          {now < m.closeAt ? <>Who's ahead? Hidden until betting closes.<span className="wide"> Not even we can see it.</span></>
            : now < keyAt ? <>The key to every seal arrives in {countdown(keyAt - now)}.</>
              : m.bets ? "The key is out. Breaking the seals…" : `Betting closed at ${clock(m.closeAt)} UTC.`}
        </p>
      ) : (
        <>
          <span className="split-side above" style={{ width: share(above) }} />
          <span className="split-side below" style={{ width: share(below) }} />
          <p className="sr">{dollars(above)} {sideOf(m, "above")}, {dollars(below)} {sideOf(m, "below")}</p>
        </>
      )}
    </div>
  );
}

/** What is known to be staked above and below the line. */
export function totalsOf(m: Market, bets: ShownBet[]) {
  const on = (place: Place) => bets.reduce((n, b) => (b.side === sideAt(place, m.currency) ? n + b.stake : n), 0n);
  return { above: on("above"), below: on("below") };
}

/** What there is to say about the bets, below them. */
export function PoolNotes({ market: m, opening, me, now, chosen }: {
  market: Market; opening: Opening; me: string | null; now: number; chosen: number | null;
}) {
  const { bets } = opening;
  const detail = bets.find((b) => b.id === chosen);
  const crowd = opening.running ? null : crowdOf(bets, m.currency, KEEPER);
  const house = bets.some((b) => b.user === KEEPER);
  if (!detail && !crowd && !house) return null;
  return (
    <div className="pool-notes">
      {detail && <OnChain market={m} bet={detail} mine={detail.user === me} />}
      {crowd && (
        <p className="hint">
          Without the house's money: {crowd.people} accounts put {dollars(crowd.above)} on{" "}
          {sideOf(m, "above")} and {dollars(crowd.below)} on {sideOf(m, "below")}, and none of them could see the others' picks.
        </p>
      )}
      {house && (
        <p className="hint">
          House bets are ours: the same amount on both sides, so there is always something to win.
          {!detail && now < m.closeAt && " Tap an envelope to see all that the chain shows."}
        </p>
      )}
    </div>
  );
}

function Result({ market: m, bet, now }: { market: Market; bet: ShownBet; now: number }) {
  if (!claimsOpen(m, now)) return null;
  const amount = payoutOf(m, bet, FEE_BPS);
  if (amount === 0n) return <em className="lost">lost</em>;
  return <em className="won">{amount > bet.stake ? `+${dollars(amount - bet.stake)}` : "stake back"}</em>;
}

/** One bet, exactly as anyone can read it from the contract's storage. */
function OnChain({ market, bet, mine }: { market: Market; bet: ShownBet; mine: boolean }) {
  const remembered = mine && !bet.side && rememberedPick(bet);
  const body = new TextDecoder().decode(bet.sealed).split("\n").slice(1, -2).join("");
  return (
    <div className="onchain">
      <h3>What everyone can see</h3>
      <dl>
        <div><dt>Account</dt><dd><a href={accountUrl(bet.user)}>{shorten(bet.user)}</a>{bet.user !== KEEPER && <> · <a href={`#record-${bet.user}`}>Track record</a></>}</dd></div>
        <div><dt>Stake</dt><dd>{dollars(bet.stake)}</dd></div>
        <div><dt>Pick</dt><dd>{bet.side ? sideOf(market, placeOf(bet.side, market.currency)) : <code>{body.slice(-132)}</code>}</dd></div>
      </dl>
      {remembered && <p className="hint">You picked {sideOf(market, placeOf(remembered, market.currency))}. That is stored in this browser and nowhere else.</p>}
    </div>
  );
}

/** Bets that landed while you were watching, so their envelopes can drop in. */
export function useArrivals(bets: ShownBet[], onArrival: (fresh: ShownBet[]) => void): Set<number> {
  const known = useRef<Set<number> | null>(null);
  const [arrived, setArrived] = useState<Set<number>>(new Set());
  const ids = bets.map((b) => b.id).join();
  useEffect(() => {
    if (!bets.length) return;
    const before = known.current;
    known.current = new Set(bets.map((b) => b.id));
    const fresh = before ? bets.filter((b) => !before.has(b.id)) : [];
    if (!fresh.length) return;
    setArrived((a) => new Set([...a, ...fresh.map((b) => b.id)]));
    onArrival(fresh);
  }, [ids]);
  return arrived;
}

export const shorten = (user: string) => `${user.slice(0, 4)}…${user.slice(-4)}`;
export const nameOf = (user: string, me: string | null) =>
  user === me ? "You" : user === KEEPER ? "House" : shorten(user);
