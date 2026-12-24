import { type Bet, type Market, SETTLE_DELAY, TESTNET, invoke, openBet, toRate, u32, u64 } from "@fx-markets/client";
import type { ReactNode } from "react";
import type { ViewProps } from "./App";
import { betState } from "./bet-state";
import { FEE_BPS, MARKETS } from "./config";
import { countdown, dayTime, rate, tusd } from "./format";
import { wordFor } from "./market";
import { rememberedPick } from "./picks";

export function MyBets({ world, account, busy, now, act, openAccount }: ViewProps) {
  const rows = world.mine.flatMap((bet) => {
    const market = world.markets.get(bet.marketId);
    return market ? [{ bet, market }] : [];
  });
  return (
    <>
      <h1>My bets</h1>
      <p className="lede">
        Seals open, markets settle and winners are paid without you. If that is running late, you can do any of it yourself here.
      </p>
      {!account && <p className="empty">You need a test account to bet. <button className="link" disabled={busy} onClick={openAccount}>Create one</button></p>}
      {account && !rows.length && <p className="empty">No bets yet. <a href="#markets">Pick a market</a></p>}
      <ul className="rows">
        {account && rows.map(({ bet, market }) => (
          <Row key={`${market.id}.${bet.id}`} {...{ bet, market, account, busy, now, act }} />
        ))}
      </ul>
    </>
  );
}

function Row({ bet, market: m, account, busy, now, act }: { bet: Bet; market: Market } & Pick<ViewProps, "busy" | "now" | "act"> & {
  account: NonNullable<ViewProps["account"]>;
}) {
  const pick = bet.pick ?? rememberedPick(m.id, bet.id);
  const state = betState(m, bet, now, FEE_BPS);
  const button = (label: string, onClick: () => void) => (
    <button className="primary" disabled={busy} onClick={onClick}>{label}</button>
  );
  const settle = () => act("Settling on the oracle price", "Settled.", () => invoke(TESTNET, MARKETS, account, "settle", u64(m.id)));
  const open = () => act("Opening your pick", "Your pick is open.", () => openBet(MARKETS, account, bet));
  const claim = (amount: bigint) =>
    act("Collecting your money", `Collected ${tusd(amount)} test dollars.`, () =>
      invoke(TESTNET, MARKETS, account, "claim", u64(m.id), u32(bet.id)));

  let status: ReactNode;
  switch (state.step) {
    case "sealed":
      status = <p>Sealed. {now < m.closeAt ? `Opens in ${countdown(m.closeAt - now)}.` : "Opening in a moment."}</p>;
      break;
    case "openable":
      status = <><p>Betting has closed, so your pick can be opened.</p>{button("Open my pick", open)}</>;
      break;
    case "waiting":
      status = <p>Open. Settles in {countdown(m.settleAt + SETTLE_DELAY - now)}.</p>;
      break;
    case "settleable":
      status = <><p>The settlement price is due.</p>{button("Settle now", settle)}</>;
      break;
    case "counting":
      status = <p>It ended {rate(toRate(m.settlePrice))}. Payouts start when every pick is open.</p>;
      break;
    case "lost":
      status = <p>Lost. It ended {rate(toRate(m.settlePrice))}.</p>;
      break;
    case "owed":
      status = <><p>{state.refund ? "Nobody won, so your stake comes back." : `You won. It ended ${rate(toRate(m.settlePrice))}.`}</p>{button(`Collect $${tusd(state.amount)}`, () => claim(state.amount))}</>;
      break;
    case "paid":
      status = <p>{state.refund ? "Refunded" : "Won, and paid"} ${tusd(state.amount)}.</p>;
  }
  return (
    <li>
      <div>
        <h3>USD/{m.currency} {pick ? wordFor(pick) : "above or below"} {rate(toRate(m.strike))} at {dayTime(m.settleAt)}</h3>
        <p>You bet ${tusd(bet.stake)}.{!bet.pick && (pick ? " Only this browser knows your pick." : " Your pick is sealed.")}</p>
      </div>
      <div className="state">{status}</div>
    </li>
  );
}
