import { type Market, type Place, SETTLE_DELAY, isCrypto, isQuick, pairOf, placeOf, strikeRate } from "@fx-markets/client";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { ViewProps } from "./App";
import { carryPlace } from "./carry";
import { CURRENCIES, LISTED } from "./config";
import { Envelope } from "./Envelope";
import { ago, clock, countdown, day, dayTime, dollars, gap, rate, shortTime } from "./format";
import { LateNotice } from "./LateNotice";
import { type Spot, type World, closedMarkets, openMarkets, quickMarket, strangersMarkets, keeperOnTime } from "./market";
import { Coin, Countdown } from "./numbers";
import type { Point } from "./rates";
import { sfx } from "./sfx";
import { Spark } from "./Spark";
import { Hero, returning } from "./Splash";
import { Arrow, LABEL } from "./Ticket";

const PLACES: Place[] = ["above", "below"];
const ROUNDS_SHOWN = 5;
const GAIN_MS = 2_500;
const FIRST_SHOWN = 6; // on a phone, where styles.css hides the rest until asked

/** Kept while the page is open, so that coming back from a market finds the board as it was. */
let allAsked = false;

/** Opens a market with this side already picked. Nothing is bet until the player says so there. */
function pick(m: Market, place: Place) {
  sfx.pick();
  carryPlace(m.id, place);
  location.hash = `market-${m.id}`;
}

/** Every market taking bets. `route` may be a currency, to see only those on it. */
export function Board({ world, account, history, now, route }: ViewProps & { route: string }) {
  const currency = LISTED.includes(route) ? route : null;
  const here = (m: Market) => !currency || m.currency === currency;
  const quick = quickMarket(world, now);
  const open = [...openMarkets(world, now).sort((a, b) => a.closeAt - b.closeAt), ...strangersMarkets(world, now)].filter((m) => here(m) && m !== quick);
  const rounds = closedMarkets(world, now).filter((m) => isQuick(m) && world.markets.has(m.id)).slice(0, ROUNDS_SHOWN);
  const [all, setAll] = useState(allAsked);
  const list = useRef<HTMLUListElement>(null);
  const showAll = () => {
    allAsked = true;
    flushSync(() => setAll(true));
    list.current?.children[FIRST_SHOWN]?.querySelector("a")?.focus({ preventScroll: true }); // the button is gone
  };
  const newcomer = !account && !returning();
  const Title = newcomer ? "h2" : "h1";
  return (
    <>
      {newcomer && <Hero />}
      {quick ? <Featured market={quick} spot={world.spots[quick.currency]} now={now} /> : <NoQuickStrip world={world} now={now} />}
      {rounds.length > 0 && (
        <nav className="rounds last-rounds" aria-label="Latest quick rounds">
          <span>Latest rounds</span>
          {rounds.map((m) => (
            <a key={m.id} href={`#market-${m.id}`}>
              {m.outcome === "Weaker" || m.outcome === "Stronger" ? <Arrow place={placeOf(m.outcome, m.currency)} /> : <i className="dot-waiting" />}
              {m.currency} {clock(m.settleAt)}
              <span className="sr">{m.outcome === "Pending" ? "not settled yet" : m.outcome === "Void" ? "stakes went back" : `ended ${placeOf(m.outcome, m.currency)}`}</span>
            </a>
          ))}
        </nav>
      )}

      <div className="board-head">
        <Title>Open markets</Title>
        <nav className="currencies" aria-label="Currencies">
          <a href="#" aria-current={currency ? undefined : "true"}><span>All</span></a>
          {LISTED.map((c) => (
            <a key={c} href={`#${c}`} aria-current={c === currency ? "true" : undefined}>
              <Coin currency={c} />
              <span>{c}</span>
              <strong>{world.spots[c] ? rate(world.spots[c].rate) : "–"}</strong>
            </a>
          ))}
        </nav>
      </div>
      <LateNotice world={world} now={now} />
      {open.length > 0
        ? <ul ref={list} className={`cards ${all ? "" : "few"}`}>{open.map((m) => <Card key={m.id} market={m} {...{ world, now }} points={history && (history[m.currency] ?? [])} />)}</ul>
        : <p className="empty">No {currency ? `${CURRENCIES[currency]} ` : ""}markets right now. New ones open every few hours while currencies trade.</p>}
      {!all && open.length > FIRST_SHOWN && <button className="show-all" onClick={showAll}>Show all {open.length} markets</button>}
      <p className="hint board-note">Soonest to close first. Where it says House, we bet the same amount on both sides, so there is always something to win.</p>
    </>
  );
}

/** The round to start with. Anyone can see it through in one sitting. */
function Featured({ market: m, spot, now }: { market: Market; spot?: Spot; now: number }) {
  const strike = rate(strikeRate(m));
  const paid = m.settleAt + SETTLE_DELAY + 60;
  return (
    <section className="quick featured" aria-label="Quick round">
      {PLACES.map((p) => (
        <button key={p} className={`side ${p}`} onClick={() => pick(m, p)}>
          <Arrow place={p} /> <b>{LABEL[p]}</b> <span>{strike}</span>
        </button>
      ))}
      <a href={`#market-${m.id}`}>
        <span className="featured-top"><strong className="flash">Quick round</strong> {isCrypto(m.currency) ? `It settles while currency markets are shut, so it's on ${CURRENCIES[m.currency]}. See` : "Bet now, see"} who won in about {Math.ceil((paid - now) / 60)} minutes</span>
        <h2>{pairOf(m.currency)} above or below {strike}?</h2>
        <span className="featured-facts">
          <span className="featured-seal"><Envelope state="sealed" /> <span><strong>{dollars(m.pool)}</strong> under seal, {picks(m.bets)}</span></span>
          {spot && <Now spot={spot} strike={strikeRate(m)} now={now} />}
        </span>
        <Countdown market={m} now={now} />
      </a>
    </section>
  );
}

function Card({ market: m, world, points, now }: { market: Market; world: World; points: Point[] | null; now: number }) {
  const strike = strikeRate(m);
  const spot = world.spots[m.currency];
  const mine = world.mine.filter((b) => b.marketId === m.id).reduce((n, b) => n + b.stake, 0n);
  const gain = useGain(m.pool);
  return (
    <li className="card">
      <a className="card-head" href={`#market-${m.id}`}>
        <Coin currency={m.currency} />
        <h3>{pairOf(m.currency)} above or below {rate(strike)}?</h3>
        <span>{dayTime(m.settleAt)}</span>
      </a>
      <Spark points={points} strike={strike} />
      {spot && <Now spot={spot} strike={strike} now={now} />}
      <p className="card-seal"><span>Split hidden until {m.closeAt - now < 72_000 ? `${clock(m.closeAt)} UTC` : day(m.closeAt)}</span></p>
      <div className="card-sides">
        {PLACES.map((p) => (
          <button key={p} className={p} aria-label={`${LABEL[p]} ${rate(strike)}, ${pairOf(m.currency)}, ${shortTime(m.settleAt)}`} onClick={() => pick(m, p)}>
            <Arrow place={p} /> {LABEL[p]}
          </button>
        ))}
      </div>
      <p className="card-foot">
        <span><strong>{dollars(m.pool)}</strong> sealed, {picks(m.bets)}</span>
        {world.house.has(m.id) ? <em>House</em> : <span>Not opened by us</span>}
        <span>{countdown(m.closeAt - now)} left</span>
        {mine > 0n && <span>You: {dollars(mine)}</span>}
        {gain > 0n && <b className="card-gain" aria-hidden="true">+{dollars(gain)} sealed</b>}
      </p>
    </li>
  );
}

const picks = (n: number) => `${n} ${n === 1 ? "pick" : "picks"}`;

/** Where the rate is. Public, and nothing to do with how people bet. */
function Now({ spot, strike, now }: { spot: Spot; strike: number; now: number }) {
  const place: Place = spot.rate >= strike ? "above" : "below";
  return (
    <span className="rate-now" title={`Reflector, ${ago(now - spot.at)}`}>
      <strong>{rate(spot.rate)}</strong> now, <span className={`word ${place}`}><Arrow place={place} /> {gap(spot.rate, strike)} {place}</span>
    </span>
  );
}

/** What has just been added to a pool, for a moment. It never says on which side: nobody knows. */
function useGain(pool: bigint): bigint {
  const before = useRef(pool);
  const [gain, setGain] = useState(0n);
  useEffect(() => {
    const more = pool - before.current;
    before.current = pool;
    if (more <= 0n) return;
    setGain(more);
    const timer = setTimeout(() => setGain(0n), GAIN_MS);
    return () => clearTimeout(timer);
  }, [pool]);
  return gain;
}

/** Says no more than the app can tell from the chain and the clock. */
function NoQuickStrip({ world, now }: { world: World; now: number }) {
  return (
    <p className="quick strip none">
      <strong>No quick market right now</strong>
      <span>
        {keeperOnTime(world)
          ? "A new one opens every ten minutes, except when no price is moving, or while our keeper hands over to its next run. A handover takes up to about half an hour."
          : `Our keeper, which opens them, is running late. Prices last reached testnet ${ago(now - world.copiedAt)}. They come back once it has caught up.`}
      </span>
    </p>
  );
}
