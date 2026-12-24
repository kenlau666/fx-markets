import { SETTLE_DELAY, TESTNET, VOID_AFTER, address, invoke, toRate, u64 } from "@fx-markets/client";
import type { Keypair } from "@stellar/stellar-sdk";
import type { Act } from "./App";
import { COVER } from "./config";
import { day, dayTime, rate, tusd } from "./format";
import type { HeldCover, Market } from "./market";

interface Props {
  market: Market;
  account: Keypair | null;
  busy: boolean;
  act: Act;
  openAccount: () => Promise<void>;
}

export function MyCover({ market, account, busy, act }: Props) {
  if (!account || market.held.length === 0) {
    return (
      <>
        <h1>My cover</h1>
        <p className="empty">You haven't bought any cover yet. <a href="#buy">See what you could lose, and cover it</a>.</p>
      </>
    );
  }
  return (
    <>
      <h1>My cover</h1>
      <ul className="rows">
        {market.held.map((c) => (
          <li key={c.offer.id}>
            <div>
              <h2>
                ${tusd(c.series.payout * BigInt(c.quantity))} if USD/{c.series.currency} is{" "}
                {c.series.paysIf === "Above" ? "below" : "above"} {rate(toRate(c.series.strike))} on {day(c.series.settleAt)}
              </h2>
              <p>You paid ${tusd(c.offer.premium * BigInt(c.quantity))} for {c.quantity} {c.quantity === 1 ? "contract" : "contracts"}.</p>
            </div>
            <Status cover={c} account={account} now={market.loadedAt} busy={busy} act={act} />
          </li>
        ))}
      </ul>
    </>
  );
}

function Status({ cover, account, now, busy, act }: { cover: HeldCover; account: Keypair; now: number; busy: boolean; act: Act }) {
  const { series, offer, quantity, paid } = cover;
  const settled = series.settlePrice > 0n ? rate(toRate(series.settlePrice)) : "";
  const claim = (label: string, amount: bigint, done: string) => (
    <button
      className="primary" disabled={busy}
      onClick={() => act("Claiming", done, () => invoke(TESTNET, COVER, account, "claim", address(account.publicKey()), u64(offer.id)))}
    >
      {label} ${tusd(amount)}
    </button>
  );
  const payout = series.payout * BigInt(quantity);
  const refund = offer.premium * BigInt(quantity);

  switch (series.outcome) {
    case "Pending":
      if (now < series.settleAt + SETTLE_DELAY) return <p className="state">Settles {dayTime(series.settleAt + SETTLE_DELAY)}</p>;
      return (
        <div className="state">
          <p>Ready to settle. Anyone can do it.</p>
          <button
            className="primary" disabled={busy}
            onClick={() => act("Settling on the oracle price", "Settled.", () => invoke(TESTNET, COVER, account, "settle", u64(series.id)))}
          >
            Settle now
          </button>
          <p className="hint">If prices are still missing by {dayTime(series.settleAt + VOID_AFTER)}, you get your money back.</p>
        </div>
      );
    case "Triggered":
      return (
        <div className="state">
          <p>It pays. The rate was {settled}.</p>
          {paid ? <p>You claimed ${tusd(payout)}.</p> : claim("Claim", payout, `Claimed ${tusd(payout)} test dollars.`)}
        </div>
      );
    case "NotTriggered":
      return <p className="state">It didn't pay. The rate was {settled}, so the seller keeps what you paid.</p>;
    case "Void":
      return (
        <div className="state">
          <p>Prices were missing, so this was called off.</p>
          {paid ? <p>You got ${tusd(refund)} back.</p> : claim("Take back", refund, `Took back ${tusd(refund)} test dollars.`)}
        </div>
      );
  }
}
