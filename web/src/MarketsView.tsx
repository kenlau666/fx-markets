import { type Bet, type Market, type Side, UNIT, placeBet, toRate } from "@fx-markets/client";
import { useEffect, useState } from "react";
import type { ViewProps } from "./App";
import { CURRENCIES, FEE_BPS, KEEPER, MARKETS } from "./config";
import { countdown, dayTime, rate, tusd } from "./format";
import { closedMarkets, loadBetsIn, openMarkets, wordFor } from "./market";
import { rememberPick } from "./picks";

const STAKES = [5, 10, 25, 50];
const SIDES: Side[] = ["Weaker", "Stronger"]; // above, below

export function MarketsView({ world, account, busy, now, act, openAccount }: ViewProps) {
  const [currency, setCurrency] = useState<string | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const open = openMarkets(world, now).filter((m) => !currency || m.currency === currency);
  const closed = closedMarkets(world, now).filter((m) => !currency || m.currency === currency).slice(0, 8);
  const market = [...open, ...closed].find((m) => m.id === chosen) ?? open[0] ?? closed[0];

  return (
    <>
      <h1>Bet on a currency. Nobody sees your pick until betting closes.</h1>
      <p className="lede">
        Your pick is sealed on your device before it's sent. When betting closes every seal opens, and the
        winners split the losing stakes.
      </p>
      <div className="pickers" role="group" aria-label="Currency">
        {[null, ...Object.keys(CURRENCIES)].map((c) => (
          <button key={c ?? "all"} aria-pressed={c === currency} onClick={() => { setCurrency(c); setChosen(null); }}>
            {c ? CURRENCIES[c] : "All"}
          </button>
        ))}
      </div>
      {!market ? (
        <p className="empty">No markets here right now. New ones open every few hours while currencies trade.</p>
      ) : (
        <div className="desk">
          <div>
            <MarketList title="Taking bets" markets={open} {...{ market, setChosen, now }} />
            <MarketList title="Betting closed" markets={closed} {...{ market, setChosen, now }} />
          </div>
          <Ticket key={market.id} {...{ market, world, account, busy, now, act, openAccount }} />
        </div>
      )}
    </>
  );
}

function MarketList({ title, markets, market, setChosen, now }: {
  title: string; markets: Market[]; market: Market; setChosen: (id: number) => void; now: number;
}) {
  if (!markets.length) return null;
  return (
    <section className="list" aria-label={title}>
      <h2>{title}</h2>
      {markets.map((m) => (
        <button key={m.id} aria-pressed={m.id === market.id} onClick={() => setChosen(m.id)}>
          <strong>USD/{m.currency} at {rate(toRate(m.strike))}: above or below?</strong>
          <span className="hint">
            {dayTime(m.settleAt)}. {tusd(m.pool)} test dollars in {m.bets} {m.bets === 1 ? "bet" : "bets"}.{" "}
            {now < m.closeAt ? `Betting closes in ${countdown(m.closeAt - now)}.` : result(m)}
          </span>
        </button>
      ))}
    </section>
  );
}

function result(m: Market): string {
  if (m.outcome === "Pending") return "Waiting for the settlement price.";
  if (m.settlePrice === 0n) return "No price was available, so stakes go back.";
  const ended = `It was ${rate(toRate(m.settlePrice))}`;
  return m.outcome === "Void" ? `${ended}, a tie, so stakes go back.` : `${ended}, ${wordFor(m.outcome)}.`;
}

function Ticket({ market: m, world, account, busy, now, act, openAccount }: ViewProps & { market: Market }) {
  const [side, setSide] = useState<Side | null>(null);
  const [stake, setStake] = useState(10);
  const spot = world.spots[m.currency];
  const strike = rate(toRate(m.strike));
  const betting = now < m.closeAt;

  const bet = () => {
    if (!account || !side) return;
    act("Sealing your pick and placing the bet", `Bet placed. Your pick is sealed until ${dayTime(m.closeAt)}.`, async () => {
      const r = await placeBet(MARKETS, account, m, side, BigInt(stake) * UNIT);
      rememberPick(m.id, Number(r.value), side);
      setSide(null);
      return r;
    });
  };

  return (
    <section className="ticket" aria-label="This market">
      <h2>Where will USD/{m.currency} be at {dayTime(m.settleAt)}?</h2>
      <dl>
        {spot && <div><dt>Now</dt><dd>{rate(spot.rate)}</dd></div>}
        <div><dt>In the pool</dt><dd>${tusd(m.pool)}</dd></div>
        <div>
          <dt>{betting ? "Betting closes in" : "Result"}</dt>
          <dd>{betting ? countdown(m.closeAt - now) : result(m)}</dd>
        </div>
        {!betting && (
          <div><dt>Bet on above / below</dt><dd>${tusd(m.weaker)} / ${tusd(m.stronger)}</dd></div>
        )}
      </dl>
      {betting && (
        <>
          <div className="sides" role="group" aria-label="Your pick">
            {SIDES.map((s) => (
              <button key={s} aria-pressed={s === side} onClick={() => setSide(s)}>
                {s === "Weaker" ? "Above" : "Below"} {strike}
              </button>
            ))}
          </div>
          <div className="stakes" role="group" aria-label="Your stake in test dollars">
            {STAKES.map((n) => (
              <button key={n} aria-pressed={n === stake} onClick={() => setStake(n)}>${n}</button>
            ))}
          </div>
          {account ? (
            <button className="primary" disabled={busy || !side} onClick={bet}>
              {side ? `Seal my pick and bet $${stake}` : "Pick a side"}
            </button>
          ) : (
            <button className="primary" disabled={busy} onClick={openAccount}>Create a test account to bet</button>
          )}
          <p className="hint">
            Win, and you get your stake back plus a share of the losing side's money, less {FEE_BPS / 100}% of that share.
            How big the share is stays unknown until the picks open. Lose, and your stake goes to the winners.
          </p>
        </>
      )}
      <Seals market={m} me={account?.publicKey()} />
    </section>
  );
}

/** Every bet in the market, exactly as the chain shows it to anyone. */
function Seals({ market, me }: { market: Market; me?: string }) {
  const [bets, setBets] = useState<Bet[]>([]);
  // A new bet or a newly opened pick changes these counts.
  useEffect(() => {
    let current = true;
    loadBetsIn(market).then((b) => current && setBets(b), () => {}); // the counts above still show
    return () => { current = false; };
  }, [market.id, market.bets, market.opened]);
  if (!bets.length) return null;
  const who = (b: Bet) => (b.user === me ? "You" : b.user === KEEPER ? "House" : `${b.user.slice(0, 4)}…${b.user.slice(-4)}`);
  return (
    <>
      <h3>Bets</h3>
      <ul className="seals">
        {bets.map((b) => (
          <li key={b.id}>
            <span>{who(b)}, ${tusd(b.stake)}</span>
            <span>{b.pick ? `picked ${wordFor(b.pick)}` : "sealed pick"}</span>
          </li>
        ))}
      </ul>
      {bets.some((b) => b.user === KEEPER) && (
        <p className="hint">The house puts the same amount on both sides of each market, so there is always something to win.</p>
      )}
    </>
  );
}
