import { type Bet, type Market, SETTLE_DELAY, TESTNET, VOID_AFTER, invoke, openBet, pairOf, placeOf, settleRate, strikeRate, u32, u64 } from "@fx-markets/client";
import type { ReactNode } from "react";
import type { ViewProps } from "./App";
import { type BetState, betState } from "./bet-state";
import { FEE_BPS, MARKETS } from "./config";
import { Envelope } from "./Envelope";
import { countdown, dayTime, dollars, rate } from "./format";
import { canSettle } from "./market";
import { LateNotice } from "./LateNotice";
import { onPhone } from "./phone";
import { rememberedPick } from "./picks";
import { betProgress } from "./progress";
import { ShareWin } from "./Share";
import { Arrow } from "./Ticket";
import { Track } from "./Track";

export function MyBets({ world, account, busy, now, act, connect, tryIt }: ViewProps) {
  const rows = world.mine.flatMap((bet) => {
    const market = world.markets.get(bet.marketId);
    return market ? [{ bet, market, state: betState(market, bet, now, FEE_BPS, canSettle(world, market)) }] : [];
  });
  const sealed = rows.filter((r) => r.state.step === "sealed");
  const playing = rows.filter((r) => r.market.outcome === "Pending").reduce((n, r) => n + r.bet.stake, 0n);
  const won = rows.reduce((n, { bet, state }) => ("refund" in state && !state.refund ? n + state.amount - bet.stake : n), 0n);

  if (!account || !rows.length) {
    return (
      <section className="nothing">
        <Envelope state="sealed" />
        <h1>No bets yet</h1>
        <p>Your sealed picks will wait here until betting closes. Only this browser will know which way you went.</p>
        {account
          ? <a className="button primary" href="#">Pick a market</a>
          : onPhone() ? <button className="primary" disabled={busy} onClick={tryIt}>Get a test account</button>
          : (
            <div className="moment-actions">
              <button className="primary" disabled={busy} onClick={connect}>Connect wallet</button>
              <button disabled={busy} onClick={tryIt}>Try it without a wallet</button>
            </div>
          )}
      </section>
    );
  }
  return (
    <>
      <header className="mine-head">
        <h1>My bets</h1>
        <dl className="prices">
          <div><dt>Sealed picks</dt><dd>{sealed.length}</dd></div>
          <div><dt>In play</dt><dd>{dollars(playing)}</dd></div>
          <div><dt>Won so far</dt><dd>{dollars(won)}</dd></div>
        </dl>
      </header>
      <p className="hint mine-record">
        Every pick opens for all to see once betting closes. <a href={`#record-${account.publicKey()}`}>See your track record as others see it</a>, and share it if you like.
      </p>
      <LateNotice world={world} now={now} />
      {[{ title: "In play", some: rows.filter((r) => !isOver(r.state)) }, { title: "Finished", some: rows.filter((r) => isOver(r.state)) }]
        .map(({ title, some }) => some.length > 0 && (
          <section key={title} className="slip-group">
            <h2>{title} <small>{some.length}</small></h2>
            <ul className="slips">
              {some.map((r) => <Slip key={`${r.market.id}.${r.bet.id}`} {...r} {...{ account, busy, now, act }} />)}
            </ul>
          </section>
        ))}
      <p className="hint">
        Seals open, markets settle and winners are paid without you. If that is running late, you can do it yourself here, as soon as the price is on testnet.
      </p>
    </>
  );
}

const isOver = (s: BetState) => s.step === "lost" || s.step === "paid";

function Slip({ bet, market: m, state, account, busy, now, act }: { bet: Bet; market: Market; state: BetState } & Pick<ViewProps, "busy" | "now" | "act"> & {
  account: NonNullable<ViewProps["account"]>;
}) {
  const pick = bet.pick ?? rememberedPick(bet);
  const place = pick && placeOf(pick, m.currency);
  const button = (label: string, onClick: () => void) => (
    <button className="primary" disabled={busy} onClick={onClick}>{label}</button>
  );
  const settle = () => act("Settling on the oracle price", "Settled.", () => invoke(TESTNET, MARKETS, account, "settle", u64(m.id)));
  const open = () => act("Recording your pick on Stellar", "Your pick is recorded.", () => openBet(MARKETS, account, bet));
  const claim = (amount: bigint) =>
    act("Collecting your money", `Collected ${dollars(amount)}.`, () =>
      invoke(TESTNET, MARKETS, account, "claim", u64(m.id), u32(bet.id)));
  const ended = m.settlePrice > 0n ? `It ended at ${rate(settleRate(m), strikeRate(m))}.` : "";

  let status: ReactNode;
  switch (state.step) {
    case "sealed":
      status = <><strong>Sealed</strong><p>{now < m.closeAt ? `Opens in ${countdown(m.closeAt - now)}` : "Opening in a moment"}</p></>;
      break;
    case "openable":
      status = <><strong>Open</strong><p>Anyone can read it now. It still has to be recorded on Stellar.</p>{button("Record my pick", open)}</>;
      break;
    case "waiting":
      status = <><strong>Open</strong><p>Settles in {countdown(m.settleAt + SETTLE_DELAY - now)}</p></>;
      break;
    case "settling":
      status = <><strong>Settling</strong><p>The price is due.</p></>;
      break;
    case "priceless":
      status = <><strong>Waiting for the price</strong><p>It is late reaching testnet. Without it by {dayTime(m.settleAt + VOID_AFTER)}, you get your stake back.</p></>;
      break;
    case "settleable":
      status = <><strong>Ready to settle</strong><p>The price is due.</p>{button("Settle now", settle)}</>;
      break;
    case "counting":
      status = <><strong>Counting</strong><p>{ended} Payouts start when every pick is open.</p></>;
      break;
    case "lost":
      status = <><strong>Lost</strong><p>{ended}</p></>;
      break;
    case "owed":
      status = (
        <>
          <strong>{state.refund ? "Stake back" : `Won ${dollars(state.amount - bet.stake)}`}</strong>
          <p>{state.refund ? "Nobody won this one." : ended}</p>
          {button(`Collect ${dollars(state.amount)}`, () => claim(state.amount))}
        </>
      );
      break;
    case "paid":
      status = (
        <>
          <strong>{state.refund ? "Stake back" : `Won ${dollars(state.amount - bet.stake)}`}</strong>
          <p>{ended} {dollars(state.amount)} paid.</p>
          <ShareWin className="quiet" market={m} bet={bet} />
        </>
      );
  }
  const won = "refund" in state && !state.refund;
  return (
    <li className={`slip ${won ? "won" : state.step}`}>
      <Envelope state={bet.pick ? "open" : "sealed"} place={bet.pick && placeOf(bet.pick, m.currency)} seed={bet.sealed} />
      <div>
        <h3>
          <a href={`#market-${m.id}`}>{pairOf(m.currency)} {place ? <><Arrow place={place} /> {place}</> : "above or below"} {rate(strikeRate(m))}</a>
        </h3>
        <p>{dollars(bet.stake)} on {dayTime(m.settleAt)}</p>
        {state.step === "sealed" && <p className="hint">{pick ? "Only this browser knows your pick." : "This browser doesn't know this pick. It still opens when betting closes."}</p>}
      </div>
      <div className="slip-status">{status}</div>
      <Track market={m} progress={betProgress(m, state, now)} now={now} asks={account!.asks} />
    </li>
  );
}
