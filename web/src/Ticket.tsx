import {
  type Market, type Place, SEAL_MARGIN, SETTLE_DELAY, TESTNET, UNIT, VOID_AFTER, invoke, isQuick, openBet, pairOf, placeBet, placeOf,
  settleRate, sideAt, strikeRate, u64,
} from "@fx-markets/client";
import { useEffect, useRef, useState } from "react";
import type { ViewProps } from "./App";
import { carriedPlace, dropCarried } from "./carry";
import { CURRENCIES, FEE_BPS, MARKETS, MIN_STAKE } from "./config";
import { explain } from "./errors";
import { ago, dayTime, dollars, gap, rate } from "./format";
import { LateNotice } from "./LateNotice";
import { type Spot, canSettle } from "./market";
import { Coin, Countdown, Rolling } from "./numbers";
import { onPhone } from "./phone";
import { rememberPick, rememberedPick } from "./picks";
import { Pool, PoolNotes, Split, totalsOf, useArrivals } from "./Pool";
import { SealDialog } from "./SealDialog";
import { type Sealing, mayHaveLanded, sealingState, stakeProblem } from "./sealing";
import { sfx } from "./sfx";
import { Track } from "./Track";
import { type ShownBet, useBets } from "./use-bets";
import { useMoments } from "./use-moments";
import { type Opening, useOpening } from "./use-opening";
import type { Wallet } from "./wallet";

const STAKES = [5, 10, 25, 50];
const PLACES: Place[] = ["above", "below"];
export const LABEL: Record<Place, string> = { above: "Above", below: "Below" };
const RECHECK_MS = 5_000;
const PHONE = "(max-width: 940px)"; // where styles.css turns the bet form into a sheet
const REACH_PX = 110; // about the middle of the big buttons

type Props = Omit<ViewProps, "history" | "activity"> & { market: Market };

/** The face-off: above against below, with the sealed envelopes in between. Bets are made on it, and it shows how they end. */
export function Ticket(props: Props) {
  const { market: m, world, account, now, refresh } = props;
  // Kept here, so that a bet on its way isn't forgotten when betting closes.
  const [sealing, setSealing] = useState<Sealing | null>(null);
  const [place, setPlace] = useState<Place | null>(() => carriedPlace(m.id));
  useEffect(dropCarried, []);
  const [chosen, setChosen] = useState<number | null>(null);
  const state = sealing && sealingState(sealing, world.mine);
  const ring = useRef<HTMLDivElement>(null);
  const me = account?.publicKey() ?? null;
  const mine = world.mine.filter((b) => b.marketId === m.id);

  const known = useBets(m, now);
  const opening = useOpening(m, known, now);
  const arrived = useArrivals(opening.bets, (fresh) => { if (fresh.some((b) => b.user !== me)) sfx.arrive(); });
  const open = now < m.closeAt;
  const reach = useOutOfReach(ring);
  const left = m.closeAt - now;
  const settled = m.outcome !== "Pending" && !opening.running;
  useMoments(m, now, mine);

  // The network may have taken the bet without telling us. The chain will.
  useEffect(() => {
    if (state !== "unsure") return;
    const timer = setInterval(refresh, RECHECK_MS);
    return () => clearInterval(timer);
  }, [state, refresh]);

  const mood = open ? (left <= 10 ? "last-ten" : left <= 60 ? "last-minute" : "") : now < m.closeAt + SEAL_MARGIN ? "waiting" : opening.running ? "opening" : "";
  const totals = totalsOf(m, opening.bets);
  const choose = (p: Place) => { sfx.pick(); setPlace(p === place ? null : p); };
  return (
    <section className={`ticket ${open ? "dock" : "over"} ${place && open ? "unfolded" : reach === "far" && open ? "thumbs-only" : ""} ${mood}`} aria-label={open ? "Place a bet" : "Result"}>
      <MatchHead {...{ market: m, now }} spot={world.spots[m.currency]} />
      <Split {...{ market: m, opening, now }} />
      <div ref={ring} key={arrived.size} className={`ring ${arrived.size ? "bump" : ""}`} role="group" aria-label="Above or below">
        {PLACES.map((p) => (
          <Panel
            key={p} place={p} market={m} open={open} picked={place} settled={settled}
            total={totals[p]} opening={opening}
            onPick={() => choose(p)}
          />
        ))}
        <Pool {...{ market: m, opening, arrived, me, now, chosen }} choose={setChosen} />
        {open && left <= 10 && left > 0 && <b key={left} className="final" aria-hidden="true">{left}</b>}
      </div>
      <LateNotice world={world} now={now} />
      {open ? <BetForm {...props} {...{ place, setPlace, setSealing }} places={reach === "far" || (place && reach === "near") ? choose : null} /> : <Steps {...props} bets={known} opened={opening.done && !opening.running} />}
      {mine.length > 0 && (
        <ul className="mine-here">
          {mine.map((b) => {
            const pick = b.pick ?? rememberedPick(b);
            const at = pick && placeOf(pick, m.currency);
            return (
              <li key={b.id}>
                {at && <Arrow place={at} />} You sealed {at ? <strong>{at}</strong> : "a pick"} for {dollars(b.stake)}
              </li>
            );
          })}
          {open && account && <li className="mine-track"><Track market={m} progress={{ done: 2 }} now={now} asks={account.asks} /></li>}
        </ul>
      )}
      <PoolNotes {...{ market: m, opening, me, now, chosen }} />
      {sealing && <SealDialog {...{ sealing, now }} market={m} mine={world.mine} onClose={() => setSealing(null)} />}
    </section>
  );
}

/**
 * On a phone, are the two big buttons on screen ("near") or scrolled away ("far")? Null on
 * wider screens, where they and the rest of the ticket are always side by side.
 */
function useOutOfReach(ring: React.RefObject<HTMLDivElement | null>): "near" | "far" | null {
  const [phone, setPhone] = useState(() => matchMedia(PHONE).matches);
  const [far, setFar] = useState(false);
  useEffect(() => {
    const media = matchMedia(PHONE);
    const onChange = () => setPhone(media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);
  useEffect(() => {
    if (!phone) return;
    const look = () => {
      const top = ring.current?.getBoundingClientRect().top ?? 0;
      setFar(top + REACH_PX < 0 || top + REACH_PX > innerHeight);
    };
    look();
    addEventListener("scroll", look, { passive: true });
    addEventListener("resize", look);
    return () => { removeEventListener("scroll", look); removeEventListener("resize", look); };
  }, [phone]);
  return phone ? (far ? "far" : "near") : null;
}

/** One corner. A button while betting is open, then where its side of the pool adds up. */
function Panel({ place, market: m, open, picked, settled, total, opening, onPick }: {
  place: Place; market: Market; open: boolean; picked: Place | null; settled: boolean; total: bigint; opening: Opening; onPick: () => void;
}) {
  const strike = rate(strikeRate(m));
  const name = <><Arrow place={place} /> <b>{LABEL[place]}</b></>;
  const side = sideAt(place, m.currency);
  if (open) {
    return (
      <div className="sides">
        <button className={`side ${place}`} aria-pressed={place === picked} onClick={onPick}>{name} <span>{strike}</span></button>
      </div>
    );
  }
  const result = !settled || m.outcome === "Void" ? "" : m.outcome === side ? "won" : "lost";
  const { latest } = opening;
  return (
    <div className={`side ${place} ${result}`}>
      {name}
      {opening.bets.some((b) => b.side) && <strong key={String(total)} className="total">{dollars(total)}</strong>}
      {latest?.side === side && <i key={latest.id} className="gain" aria-hidden="true">+{dollars(latest.stake)}</i>}
      {result === "won" && <em className="stamp">Wins</em>}
    </div>
  );
}

/** What this market asks, where the rate is now, and how long is left. */
function MatchHead({ market: m, spot, now }: { market: Market; spot?: Spot; now: number }) {
  const strike = strikeRate(m);
  const settled = m.settlePrice > 0n ? settleRate(m) : null;
  const shown = settled ?? spot?.rate;
  const place: Place | null = !shown ? null : shown >= strike ? "above" : "below";
  return (
    <header className="market-head">
      <Coin currency={m.currency} />
      <div>
        <h1>{pairOf(m.currency)} above or below {rate(strike)}?</h1>
        <p>{isQuick(m) && <span className="tag">Quick</span>}{CURRENCIES[m.currency]}, {dayTime(m.settleAt)}</p>
      </div>
      {shown && place && (
        <dl className="prices">
          <div className={place}>
            <dt>{settled ? "It ended at" : `Reflector, ${ago(now - spot!.at)}`}</dt>
            <dd>
              <Rolling text={rate(shown, settled ? strike : undefined)} />
              <small><Arrow place={place} /> {gap(shown, strike)} {place}</small>
            </dd>
          </div>
        </dl>
      )}
      <Countdown market={m} now={now} />
    </header>
  );
}

/** Once a side is picked, this slides up from the bottom of a phone. */
function BetForm({ market: m, account, balance, busy, act, connect, tryIt, place, setPlace, setSealing, places }: Props & {
  place: Place | null; setPlace: (p: Place | null) => void;
  /** Shows the two sides here as well, within reach of a thumb. */
  places: ((p: Place) => void) | null;
  setSealing: React.Dispatch<React.SetStateAction<Sealing | null>>;
}) {
  const [stake, setStake] = useState("10");
  const amount = BigInt(Math.round((Number(stake) || 0) * 100)) * (UNIT / 100n);
  const hours = Math.round((m.settleAt - m.closeAt) / 3600);
  const phone = onPhone();
  const problem = place ? stakeProblem(amount, MIN_STAKE, balance ?? null) : "Pick a side";

  const bet = async () => {
    if (!account || !place) return;
    const pick = sideAt(place, m.currency);
    const update = (more: Partial<Sealing>) => setSealing((s) => s && { ...s, ...more });
    setSealing({ market: m, side: pick, stake: amount, asks: account.asks });
    const wallet: Wallet = {
      ...account,
      signTransaction: async (xdr) => {
        update({ approved: false }); // it asks again if a first try didn't land
        const signed = await account.signTransaction(xdr);
        update({ approved: true });
        return signed;
      },
    };
    await act("Sealing your pick and placing the bet", null, async () => {
      try {
        const { hash } = await placeBet(MARKETS, wallet, m, pick, amount, {
          onSealed: (commitment) => {
            rememberPick(commitment, pick); // before it is sent, so that it can't be lost
            update({ commitment });
          },
        });
        update({ hash });
        setPlace(null);
        return { hash };
      } catch (e) {
        update({ error: { text: explain(e), unsure: mayHaveLanded(e) } });
        throw e;
      }
    });
  };

  return (
    <div className="ticket-more">
      {places && (
        <div className="thumbs" role="group" aria-label="Above or below, again">
          {PLACES.map((p) => (
            <button key={p} className={p} aria-pressed={p === place} onClick={() => places(p)}>
              <Arrow place={p} /> {LABEL[p]} {rate(strikeRate(m))}
            </button>
          ))}
        </div>
      )}
      <div className="stakes" role="group" aria-label="Your stake in test dollars">
        {STAKES.map((n) => (
          <button key={n} aria-pressed={String(n) === stake} onClick={() => { sfx.click(); setStake(String(n)); }}>${n}</button>
        ))}
        <label>
          <span aria-hidden="true">$</span>
          <input
            type="number" inputMode="decimal" min={Number(MIN_STAKE / UNIT)} step="1" value={stake} aria-label="Other amount"
            onChange={(e) => setStake(e.target.value)}
          />
        </label>
      </div>
      {!account || balance || balance === undefined ? (
        <button className="primary" disabled={busy || problem !== null} onClick={account ? bet : phone ? tryIt : connect}>
          {problem ?? (account ? `Seal my pick and bet ${dollars(amount)}` : `${phone ? "Get a test account" : "Connect Varial"} to bet ${dollars(amount)}`)}
        </button>
      ) : (
        <button className="primary" disabled={busy} onClick={connect}>Get 1,000 test dollars to bet</button>
      )}
      {!account && !phone && <button className="quiet" disabled={busy} onClick={tryIt}>Try it without a wallet</button>}
      <p className="hint">
        {!account && (phone
          ? "The test account is kept in this browser, with 1,000 test dollars in it. On a computer, you can bet with the Varial wallet instead. "
          : "Varial (formerly Freighter) has to be set to testnet. Either way, we give you 1,000 test dollars. ")}
        Win, and you get your stake back plus a share of the losing stakes. How big a share, nobody knows until the seals open.{" "}
        {isQuick(m)
          ? `Betting closes two minutes before the price, and payouts follow about ${SETTLE_DELAY / 60 + 1} minutes after it.`
          : `Betting closes ${hours === 1 ? "an hour" : `${hours} hours`} before the price, so that waiting until the last minute helps less.`}
      </p>
    </div>
  );
}

/** What happens after betting closes, in order, with a button for whatever is due. Anyone can press them. */
function Steps({ market: m, world, bets, opened, account, busy, now, act }: Props & { bets: ShownBet[]; opened: boolean }) {
  const unopened = bets.filter((b) => !b.pick);
  const picksOut = now >= m.closeAt + SEAL_MARGIN;
  const due = now >= m.settleAt + SETTLE_DELAY;
  const settled = m.outcome !== "Pending";
  const settles = due && !settled && canSettle(world, m);
  const settleable = settles === "yes";
  const refundAt = m.settleAt + VOID_AFTER;

  const record = () =>
    act("Recording the open picks on Stellar", "The picks are recorded on Stellar.", async () => {
      let last = { hash: "" };
      for (const b of unopened) last = await openBet(MARKETS, account!, b);
      return last;
    });
  const settle = () =>
    act("Settling on the oracle price", "Settled.", () => invoke(TESTNET, MARKETS, account!, "settle", u64(m.id)));

  return (
    <div className="ticket-more">
      <h2>{settled ? <Outcome market={m} /> : opened ? "The picks are out. Now the price decides." : "Betting is closed"}</h2>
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
          {settled ? settledOn(m)
            : !due ? `Settles after ${dayTime(m.settleAt + SETTLE_DELAY)}`
              : settleable ? "Ready to settle"
                : settles === "unknown" ? "Settling any moment now"
                  : `Waiting for the price. Only our relayer can copy it to testnet, and it is running late. If it isn't here by ${dayTime(refundAt)}, everyone gets their stake back`}
          {account && settleable && <button disabled={busy} onClick={settle}>Settle it now</button>}
        </li>
        <li className={settled ? "done" : ""}>
          {m.outcome === "Void" ? "Everyone gets their stake back"
            : `Winners ${settled ? "get" : "will get"} their stake back plus the losing stakes, less ${FEE_BPS / 100}% of the winnings`}
        </li>
      </ol>
      {!settled && <p className="hint">Our keeper does each step. Anyone else can too, once the price is on testnet.</p>}
    </div>
  );
}

function settledOn(m: Market) {
  if (m.settlePrice === 0n) return "Called off: no price arrived in time";
  return m.records === 1 ? "Settled on Reflector's price at settlement time" : `Settled on the average of ${m.recordsUsed} Reflector prices`;
}

export function Outcome({ market: m }: { market: Market }) {
  if (m.outcome === "Pending") return null;
  if (m.settlePrice === 0n) return <>No price came, so stakes go back</>;
  const price = rate(settleRate(m), strikeRate(m));
  if (m.outcome === "Void") return <>A tie at {price}, so stakes go back</>;
  const place = placeOf(m.outcome, m.currency);
  return <><Arrow place={place} /> It ended {place}, at {price}</>;
}

export function Arrow({ place }: { place: Place }) {
  return (
    <svg className={`arrow ${place}`} viewBox="0 0 12 10" aria-hidden="true">
      <polygon points={place === "above" ? "6,0 12,10 0,10" : "6,10 12,0 0,0"} />
    </svg>
  );
}
