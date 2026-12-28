import { type Market, SEAL_MARGIN, claimsOpen, payoutOf } from "@fx-markets/client";
import { useEffect, useRef, useState } from "react";
import { FEE_BPS, KEEPER, accountUrl } from "./config";
import { Envelope } from "./Envelope";
import { clock, countdown, dayTime, dollars } from "./format";
import { crowdOf, wordFor } from "./market";
import { rememberedPick } from "./picks";
import type { ShownBet } from "./use-bets";

const SHOWN = 18;
const STAGGER_MS = 140;

/** Everything staked on a market: envelopes nobody can read, then all of them opening at once. */
export function Pool({ market: m, bets, me, now }: { market: Market; bets: ShownBet[]; me: string | null; now: number }) {
  const [all, setAll] = useState(false);
  const [chosen, setChosen] = useState<number | null>(null);
  const [plays, setPlays] = useState(0);
  const arrived = useArrivals(bets);
  const section = useRef<HTMLElement>(null);
  const seen = useSeen(section);

  const closed = now >= m.closeAt;
  const open = bets.filter((b) => b.side);
  const everyPickOpen = bets.length > 0 && open.length === bets.length;
  const detail = bets.find((b) => b.id === chosen);
  const shown = all ? bets : bets.slice(0, SHOWN);

  return (
    <section ref={section} className={`pool ${seen ? "" : "unseen"}`} aria-labelledby="pool-title">
      <div className="pool-head">
        <h2 id="pool-title">{dollars(m.pool)} {closed ? "in the pool" : "under seal"}</h2>
        {everyPickOpen && <button className="quiet" onClick={() => setPlays(plays + 1)}>Replay the opening</button>}
      </div>

      <Split key={plays} {...{ market: m, bets, closed, now }} />

      {closed && <Crowd bets={bets} />}

      <ul className="envelopes">
        {shown.map((b, i) => (
          <li key={`${b.id}.${plays}`} className={arrived.has(b.id) ? "arrived" : undefined}>
            <button aria-expanded={chosen === b.id} onClick={() => setChosen(chosen === b.id ? null : b.id)}>
              <Envelope state={b.side ? "open" : "sealed"} side={b.side} seed={b.sealed} delay={i * STAGGER_MS} />
              <strong>{dollars(b.stake)}</strong>
              <span>{nameOf(b.user, me)}</span>
              <span className="sr">{b.side ? `picked ${wordFor(b.side)}` : "sealed pick"}</span>
              <Result market={m} bet={b} now={now} />
            </button>
          </li>
        ))}
      </ul>
      {!bets.length && <p className="hint">{m.bets ? "Loading the sealed bets…" : "Nobody has bet on this yet. Yours would be the first seal."}</p>}
      {bets.length > SHOWN && !all && <button className="quiet" onClick={() => setAll(true)}>Show all {bets.length} bets</button>}

      {detail && <OnChain bet={detail} mine={detail.user === me} />}
      {!detail && bets.length > 0 && !closed && (
        <p className="hint">Tap an envelope to see exactly what the chain shows about it.</p>
      )}
      {bets.some((b) => b.user === KEEPER) && (
        <p className="hint">
          House bets are ours: the same amount on both sides of each market, so there is always something to win.
        </p>
      )}
    </section>
  );
}

/** How the pool splits between the two sides. Nobody knows until the seals open. */
function Split({ market: m, bets, closed, now }: { market: Market; bets: ShownBet[]; closed: boolean; now: number }) {
  const sum = (side: "Weaker" | "Stronger") => bets.reduce((n, b) => (b.side === side ? n + b.stake : n), 0n);
  const [above, below] = [sum("Weaker"), sum("Stronger")];
  const sealed = m.pool - above - below;
  if (!closed || above + below === 0n) {
    return (
      <div className="split">
        <p className="split-cover">
          {!closed ? <>Split hidden until {dayTime(m.closeAt)}. Not even we can see it.</>
            : now < m.closeAt + SEAL_MARGIN ? <>Betting has closed. The key to every seal arrives in {countdown(m.closeAt + SEAL_MARGIN - now)}.</>
              : bets.length ? <>The key is out. Breaking the seals…</> : <>Betting closed at {clock(m.closeAt)} UTC.</>}
        </p>
      </div>
    );
  }
  return (
    <div className="split open" style={{ "--stakes-above": Number(above) / 1e7, "--stakes-below": Number(below) / 1e7 } as React.CSSProperties}>
      <p className={`split-side Weaker ${m.outcome === "Stronger" ? "lost" : ""}`}><strong>{dollars(above)}</strong> above</p>
      <p className={`split-side Stronger ${m.outcome === "Weaker" ? "lost" : ""}`}><strong>{dollars(below)}</strong> below</p>
      {sealed > 0n && <p className="split-rest">{dollars(sealed)} still opening</p>}
      <span className="split-tear" aria-hidden="true" />
    </div>
  );
}

/** What people thought, without the house's bets, which are the same on both sides. */
function Crowd({ bets }: { bets: ShownBet[] }) {
  const crowd = crowdOf(bets, KEEPER);
  if (!crowd) return null;
  return (
    <p className="hint">
      Without the house's money: {crowd.people} accounts put {dollars(crowd.above)} on
      above and {dollars(crowd.below)} on below, and none of them could see the others' picks.
    </p>
  );
}

function Result({ market: m, bet, now }: { market: Market; bet: ShownBet; now: number }) {
  if (!claimsOpen(m, now)) return null;
  const amount = payoutOf(m, bet, FEE_BPS);
  if (amount === 0n) return <em className="lost">lost</em>;
  return <em className="won">{amount > bet.stake ? `+${dollars(amount - bet.stake)}` : "stake back"}</em>;
}

/** One bet, exactly as anyone can read it from the contract's storage. */
function OnChain({ bet, mine }: { bet: ShownBet; mine: boolean }) {
  const remembered = mine && !bet.side && rememberedPick(bet);
  const body = new TextDecoder().decode(bet.sealed).split("\n").slice(1, -2).join("");
  return (
    <div className="onchain">
      <h3>What everyone can see</h3>
      <dl>
        <div><dt>Account</dt><dd><a href={accountUrl(bet.user)}>{shorten(bet.user)}</a>{bet.user !== KEEPER && <> · <a href={`#record-${bet.user}`}>Track record</a></>}</dd></div>
        <div><dt>Stake</dt><dd>{dollars(bet.stake)}</dd></div>
        <div><dt>Pick</dt><dd>{bet.side ? wordFor(bet.side) : <code>{body.slice(-132)}</code>}</dd></div>
      </dl>
      {remembered && <p className="hint">You picked {wordFor(remembered)}. That is stored in this browser and nowhere else.</p>}
    </div>
  );
}

/** Has this been on screen yet? The seals wait to break until someone can watch. */
function useSeen(ref: React.RefObject<HTMLElement | null>): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([e]) => { if (e.isIntersecting) setSeen(true); }, { rootMargin: "0px 0px -35% 0px" });
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  return seen;
}

/** Bets that landed while you were watching, so their seals can drop in. */
function useArrivals(bets: ShownBet[]): Set<number> {
  const known = useRef<Set<number> | null>(null);
  const [arrived, setArrived] = useState<Set<number>>(new Set());
  const ids = bets.map((b) => b.id).join();
  useEffect(() => {
    if (!bets.length) return;
    const before = known.current;
    if (before) {
      const fresh = bets.filter((b) => !before.has(b.id)).map((b) => b.id);
      if (fresh.length) setArrived((a) => new Set([...a, ...fresh]));
    }
    known.current = new Set(bets.map((b) => b.id));
  }, [ids]);
  return arrived;
}

export const shorten = (user: string) => `${user.slice(0, 4)}…${user.slice(-4)}`;
export const nameOf = (user: string, me: string | null) =>
  user === me ? "You" : user === KEEPER ? "House" : shorten(user);
