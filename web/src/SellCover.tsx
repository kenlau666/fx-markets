import {
  type Offer, type Series, RESOLUTION, TESTNET, UNIT, address, chanceBelow, i128, invoke, quote,
  roundStrikeBelow, seriesParams, toOraclePrice, toRate, u32, u64,
} from "@fx-markets/client";
import type { Keypair } from "@stellar/stellar-sdk";
import { useState } from "react";
import type { Act } from "./App";
import { COVER, CURRENCIES, FEE_BPS } from "./config";
import { day, dayTime, rate, tusd } from "./format";
import { type Market, left, openSeries } from "./market";

interface Props {
  market: Market;
  account: Keypair | null;
  busy: boolean;
  act: Act;
  openAccount: () => Promise<void>;
}

const DAY = 86_400;
const NEW = "new";
const NEW_SERIES = { payout: 10n * UNIT, records: 6, minRecords: 3, closeBefore: 3600 };

export function SellCover({ market, account, busy, act, openAccount }: Props) {
  const [currency, setCurrency] = useState("BRL");
  const [choice, setChoice] = useState<string | null>(null);
  const [date, setDate] = useState(isoDay(market.loadedAt + 7 * DAY));
  const [strikeText, setStrikeText] = useState("");
  const [premiumText, setPremiumText] = useState("");
  const [contracts, setContracts] = useState(5);

  const me = account?.publicKey();
  const spot = market.spots[currency];
  const open = openSeries(market, currency, market.loadedAt);
  const existing = choice === NEW ? undefined : (open.find((s) => String(s.id) === choice) ?? open[0]);

  const settleAt = existing?.settleAt ?? noonUtc(date);
  const seconds = settleAt - market.loadedAt;
  const suggestedStrike = spot && seconds > 0
    ? roundStrikeBelow({ currency, spotRate: spot.rate, seconds, sigmas: 0.8 }) : 0;
  const strikeRate = existing ? toRate(existing.strike) : Number(strikeText) || suggestedStrike;
  const payout = existing?.payout ?? NEW_SERIES.payout;
  const chance = spot && strikeRate > 0 && seconds > 0
    ? chanceBelow({ currency, spotRate: spot.rate, strikeRate, seconds }) : 0;
  const suggestedPremium = quote(chance, payout) ?? payout / 10n;
  const premium = premiumText ? BigInt(Math.round(Number(premiumText) * 1e7)) : suggestedPremium;

  const count = BigInt(Math.max(0, Math.floor(contracts)));
  const locked = payout * count;
  const earned = premium * count;
  const fee = (earned * FEE_BPS) / 10_000n;
  const problem =
    count < 1n ? "Offer at least one contract."
    : premium <= 0n || premium >= payout ? `Ask for more than $0 and less than the $${tusd(payout)} a contract pays.`
    : !existing && seconds < DAY / 2 ? "Pick a date at least a day away."
    : !(strikeRate > 0) ? "Enter the rate it pays below."
    : null;

  const sell = () =>
    act("Locking the payout and posting your offer", `Offered ${count} contracts at $${tusd(premium)} each.`, async () => {
      const id = existing?.id ?? Number(
        (await invoke(TESTNET, COVER, account!, "create_series", seriesParams({
          currency, strike: toOraclePrice(strikeRate), payout, settleAt,
          closeAt: settleAt - NEW_SERIES.closeBefore, records: NEW_SERIES.records, minRecords: NEW_SERIES.minRecords,
        }))).value,
      );
      return invoke(TESTNET, COVER, account!, "offer", address(me!), u64(id), i128(premium), u32(Number(count)));
    });

  const mine = market.series.flatMap((s) => s.offers.filter((o) => o.seller === me).map((offer) => ({ s, offer }))).reverse();

  return (
    <>
      <h1>Sell cover</h1>
      <p className="lede">
        Someone pays you now to take the risk that the dollar falls. You lock the full payout, so the most you
        can lose is what you put in.
      </p>
      <form className="sell" onSubmit={(e) => { e.preventDefault(); account ? sell() : openAccount(); }}>
        <div className="fields">
          <label className="field">
            <span>Currency</span>
            <select value={currency} onChange={(e) => { setCurrency(e.target.value); setChoice(null); setStrikeText(""); setPremiumText(""); }}>
              {Object.entries(CURRENCIES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Cover</span>
            <select value={existing ? String(existing.id) : NEW} onChange={(e) => { setChoice(e.target.value); setPremiumText(""); }}>
              {open.map((s) => <option key={s.id} value={s.id}>Below {rate(toRate(s.strike))} on {day(s.settleAt)}</option>)}
              <option value={NEW}>Set my own terms</option>
            </select>
          </label>
          {!existing && (
            <>
              <label className="field">
                <span>Settles on, at 12:00 UTC</span>
                <input type="date" value={date} min={isoDay(market.loadedAt + DAY)} onChange={(e) => setDate(e.target.value)} />
              </label>
              <label className="field">
                <span>Pays if a dollar is below</span>
                <input type="number" step="any" min={0} value={strikeText} placeholder={String(suggestedStrike)} onChange={(e) => setStrikeText(e.target.value)} />
              </label>
            </>
          )}
          <label className="field">
            <span>Your price per contract, in dollars</span>
            <input type="number" step="0.01" min={0} value={premiumText} placeholder={tusd(suggestedPremium)} onChange={(e) => setPremiumText(e.target.value)} />
          </label>
          <label className="field">
            <span>Contracts, each paying ${Number(payout) / 1e7}</span>
            <input type="number" min={1} max={10_000} value={contracts || ""} onChange={(e) => setContracts(Number(e.target.value))} />
          </label>
        </div>
        <div className="terms">
          <dl>
            <div><dt>You lock now</dt><dd>${tusd(locked)}</dd></div>
            <div><dt>If all sell and it doesn't pay, you gain</dt><dd>${tusd(earned - fee)}</dd></div>
            <div><dt>If all sell and it pays, you lose</dt><dd className="loss">${tusd(locked - earned + fee)}</dd></div>
          </dl>
          <button type="submit" className="primary" disabled={busy || (account !== null && problem !== null)}>
            {account ? `Lock $${tusd(locked)} and offer` : "Create a test account to sell"}
          </button>
          <p className="hint">
            {account && problem ? problem
              : `Today's rate is ${spot ? rate(spot.rate) : "unknown"}. A rough model puts the chance of paying at ${Math.round(chance * 100)}%. The fee is ${Number(FEE_BPS) / 100}% of what buyers pay you.`}
          </p>
        </div>
      </form>

      {mine.length > 0 && (
        <section>
          <h2>Your offers</h2>
          <ul className="rows">
            {mine.map(({ s, offer }) => (
              <li key={offer.id}>
                <div>
                  <h3>USD/{s.currency} below {rate(toRate(s.strike))} on {day(s.settleAt)}</h3>
                  {offer.quantity > 0 && <p>Sold {offer.sold} of {offer.quantity} at ${tusd(offer.premium)} each.</p>}
                </div>
                <OfferAction s={s} offer={offer} account={account!} busy={busy} act={act} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function OfferAction({ s, offer, account, busy, act }: { s: Series; offer: Offer; account: Keypair; busy: boolean; act: Act }) {
  if (s.outcome !== "Pending") {
    if (offer.withdrawn) return <p className="state">Settled, and your money is back in your account.</p>;
    return (
      <button className="primary" disabled={busy}
        onClick={() => act("Withdrawing", "Withdrawn.", () => invoke(TESTNET, COVER, account, "withdraw", u64(offer.id)))}>
        Withdraw what's yours
      </button>
    );
  }
  if (left(offer) === 0) {
    return <p className="state">{offer.sold ? `Sold out. Settles ${dayTime(s.settleAt)}.` : "Cancelled before any sold."}</p>;
  }
  return (
    <button disabled={busy}
      onClick={() => act("Cancelling", "Cancelled what was left, and unlocked its payout.", () => invoke(TESTNET, COVER, account, "cancel", u64(offer.id)))}>
      Cancel the {left(offer)} unsold
    </button>
  );
}

function isoDay(ts: number): string {
  return new Date(ts * 1000).toISOString().slice(0, 10);
}

function noonUtc(date: string): number {
  const ts = Date.parse(`${date}T12:00:00Z`) / 1000;
  return Number.isFinite(ts) ? Math.floor(ts / RESOLUTION) * RESOLUTION : 0;
}
