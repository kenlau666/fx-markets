import { type Market, SEAL_MARGIN, SETTLE_DELAY, type Side, TESTNET, UNIT, invoke, openBet, placeBet, toRate, u64 } from "@fx-markets/client";
import { useState } from "react";
import type { ViewProps } from "./App";
import { FEE_BPS, MARKETS } from "./config";
import { clock, dayTime, dollars, rate } from "./format";
import { wordFor } from "./market";
import { rememberPick, rememberedPick } from "./picks";
import { SealDialog, type Sealing } from "./SealDialog";
import type { ShownBet } from "./use-bets";

const STAKES = [5, 10, 25, 50];
const SIDES: Side[] = ["Weaker", "Stronger"]; // above, below

type Props = Omit<ViewProps, "history" | "activity"> & { market: Market; bets: ShownBet[] };

export function Ticket(props: Props) {
  return props.now < props.market.closeAt ? <BetTicket {...props} /> : <ClosedTicket {...props} />;
}

/** On a phone this is docked to the bottom, and unfolds once a side is picked. */
function BetTicket({ market: m, world, account, balance, busy, act, openAccount }: Props) {
  const [side, setSide] = useState<Side | null>(null);
  const [stake, setStake] = useState("10");
  const [sealing, setSealing] = useState<Sealing | null>(null);
  const strike = rate(toRate(m.strike));
  const amount = BigInt(Math.round((Number(stake) || 0) * 100)) * (UNIT / 100n);
  const mine = world.mine.filter((b) => b.marketId === m.id);
  const problem =
    !side ? "Pick a side"
    : amount <= 0n ? "Enter a stake"
    : balance !== null && amount > balance ? "More than you have"
    : null;

  const bet = async () => {
    if (!account || !side) return;
    const pick = side;
    setSealing({ market: m, side: pick, stake: amount });
    const error = await act("Sealing your pick and placing the bet", null, async () => {
      const r = await placeBet(MARKETS, account, m, pick, amount);
      rememberPick(m.id, Number(r.value), pick);
      setSealing((s) => s && { ...s, placed: { betId: Number(r.value), hash: r.hash } });
      return r;
    });
    if (error) setSealing((s) => s && { ...s, error });
    else setSide(null);
  };

  return (
    <section className={`ticket dock ${side ? "unfolded" : ""}`} aria-label="Place a bet">
      <h2>Where will it be at {clock(m.settleAt)} UTC?</h2>
      <div className="sides" role="group" aria-label="Your pick">
        {SIDES.map((s) => (
          <button key={s} className={s} aria-pressed={s === side} onClick={() => setSide(s === side ? null : s)}>
            <Arrow side={s} /> {s === "Weaker" ? "Above" : "Below"} <span>{strike}</span>
          </button>
        ))}
      </div>
      <div className="ticket-more">
        <div className="stakes" role="group" aria-label="Your stake in test dollars">
          {STAKES.map((n) => (
            <button key={n} aria-pressed={String(n) === stake} onClick={() => setStake(String(n))}>${n}</button>
          ))}
          <label>
            <span aria-hidden="true">$</span>
            <input
              type="number" inputMode="decimal" min="1" step="1" value={stake} aria-label="Other amount"
              onChange={(e) => setStake(e.target.value)}
            />
          </label>
        </div>
        {account ? (
          <button className="primary" disabled={busy || problem !== null} onClick={bet}>
            {problem ?? `Seal my pick and bet ${dollars(amount)}`}
          </button>
        ) : (
          <button className="primary" disabled={busy} onClick={openAccount}>Create a test account to bet</button>
        )}
        <p className="hint">
          Win, and you get your stake back plus a share of the losing stakes. How big a share, nobody knows until the
          seals open.
        </p>
      </div>
      {mine.length > 0 && (
        <ul className="mine-here">
          {mine.map((b) => {
            const pick = rememberedPick(m.id, b.id);
            return (
              <li key={b.id}>
                {pick && <Arrow side={pick} />} You sealed {pick ? <strong>{wordFor(pick)}</strong> : "a pick"} for {dollars(b.stake)}
              </li>
            );
          })}
        </ul>
      )}
      {sealing && <SealDialog sealing={sealing} onClose={() => setSealing(null)} />}
    </section>
  );
}

/** What happens after betting closes, in order, with a button for whatever is due. Anyone can press them. */
function ClosedTicket({ market: m, bets, account, busy, now, act }: Props) {
  const unopened = bets.filter((b) => !b.pick);
  const picksOut = now >= m.closeAt + SEAL_MARGIN;
  const due = now >= m.settleAt + SETTLE_DELAY;
  const settled = m.outcome !== "Pending";

  const record = () =>
    act("Recording the open picks on Stellar", "The picks are recorded on Stellar.", async () => {
      let last = { hash: "" };
      for (const b of unopened) last = await openBet(MARKETS, account!, b);
      return last;
    });
  const settle = () =>
    act("Settling on the oracle price", "Settled.", () => invoke(TESTNET, MARKETS, account!, "settle", u64(m.id)));

  return (
    <section className="ticket" aria-label="Result">
      <h2>{settled ? <Outcome market={m} /> : "Betting is closed"}</h2>
      <ol className="steps">
        <li className="done">Betting closed at {dayTime(m.closeAt)}</li>
        <li className={m.opened === m.bets ? "done" : "now"}>
          {m.opened === m.bets ? "Every pick is open"
            : picksOut ? `${m.opened} of ${m.bets} open picks recorded on Stellar`
              : `The seals open ${SEAL_MARGIN} seconds after closing`}
          {account && picksOut && unopened.length > 0 && !settled && (
            <button disabled={busy} onClick={record}>Record {unopened.length === 1 ? "it" : `all ${unopened.length}`} now</button>
          )}
        </li>
        <li className={settled ? "done" : due ? "now" : ""}>
          {settled ? settledOn(m) : `Settles after ${dayTime(m.settleAt + SETTLE_DELAY)}`}
          {account && due && !settled && <button disabled={busy} onClick={settle}>Settle it now</button>}
        </li>
        <li className={settled ? "done" : ""}>
          {m.outcome === "Void" ? "Everyone gets their stake back"
            : `Winners ${settled ? "get" : "will get"} their stake back plus the losing stakes, less ${FEE_BPS / 100}% of the winnings`}
        </li>
      </ol>
      <p className="hint">Our keeper does each step. If it is late, anyone can.</p>
    </section>
  );
}

function settledOn(m: Market) {
  if (m.settlePrice === 0n) return "Called off: no price arrived in time";
  return m.records === 1 ? "Settled on Reflector's price at settlement time" : `Settled on the average of ${m.records} Reflector prices`;
}

export function Outcome({ market: m }: { market: Market }) {
  if (m.outcome === "Pending") return null;
  if (m.settlePrice === 0n) return <>No price came, so stakes go back</>;
  const price = rate(toRate(m.settlePrice));
  if (m.outcome === "Void") return <>A tie at {price}, so stakes go back</>;
  return <><Arrow side={m.outcome} /> It ended {wordFor(m.outcome)}, at {price}</>;
}

export function Arrow({ side }: { side: Side }) {
  return (
    <svg className={`arrow ${side}`} viewBox="0 0 12 10" aria-hidden="true">
      <polygon points={side === "Weaker" ? "6,0 12,10 0,10" : "6,10 12,0 0,0"} />
    </svg>
  );
}
