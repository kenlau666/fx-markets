import { TESTNET, address, invoke, toRate, u32, u64 } from "@fx-markets/client";
import type { Keypair } from "@stellar/stellar-sdk";
import { useState } from "react";
import type { Act } from "./App";
import { COVER, CURRENCIES } from "./config";
import { type Situation, suggestedContracts, suggestedRate } from "./cover-math";
import { day, dayTime, money, rate, tusd } from "./format";
import { type Market, bestOffer, left, openSeries } from "./market";
import { PayoffChart } from "./PayoffChart";

interface Props {
  market: Market;
  account: Keypair | null;
  busy: boolean;
  act: Act;
  openAccount: () => Promise<void>;
}

export function BuyCover({ market, account, busy, act, openAccount }: Props) {
  const me = account?.publicKey() ?? null;
  const [currency, setCurrency] = useState("BRL");
  const [dollars, setDollars] = useState(2000);
  const [settleAt, setSettleAt] = useState<number | null>(null);
  const [seriesId, setSeriesId] = useState<number | null>(null);
  const [wanted, setWanted] = useState<number | null>(null); // null: use the suggestion

  const forSale = openSeries(market, currency, market.loadedAt).filter((s) => bestOffer(s, 1, me));
  const dates = [...new Set(forSale.map((s) => s.settleAt))];
  const date = settleAt !== null && dates.includes(settleAt) ? settleAt : dates[dates.length - 1];
  const strikes = forSale.filter((s) => s.settleAt === date);
  const series = strikes.find((s) => s.id === seriesId) ?? strikes[0];

  const sentence = (
    <h1 className="sentence">
      I'm paid{" "}
      <label className="blank money">
        <span className="sr">Dollars you will be paid</span>
        <span aria-hidden="true">$</span>
        <input
          type="number" min={10} max={1_000_000} step={10} value={dollars || ""}
          style={{ width: `${Math.max(3, String(dollars || "").length)}ch` }}
          onChange={(e) => { setDollars(Math.max(0, Number(e.target.value))); setWanted(null); }}
        />
      </label>{" "}
      {dates.length > 0 && (
        <>
          on{" "}
          <select
            className="blank" aria-label="Date you will be paid" value={date}
            onChange={(e) => { setSettleAt(Number(e.target.value)); setWanted(null); }}
          >
            {dates.map((d) => <option key={d} value={d}>{day(d)}</option>)}
          </select>{" "}
        </>
      )}
      and I spend{" "}
      <select
        className="blank" aria-label="Currency you spend" value={currency}
        onChange={(e) => { setCurrency(e.target.value); setWanted(null); }}
      >
        {Object.entries(CURRENCIES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
      </select>
    </h1>
  );

  const spot = market.spots[currency];
  if (!series || !spot) {
    return (
      <>
        {sentence}
        <p className="empty">
          Nobody is selling cover for {CURRENCIES[currency]} right now. Pick another currency, or{" "}
          <a href="#sell">offer some yourself</a>.
        </p>
      </>
    );
  }

  const situation: Situation = {
    dollars, spot: spot.rate, strike: toRate(series.strike), payout: Number(series.payout) / 1e7,
    premium: Number(bestOffer(series, 1, me)!.premium) / 1e7,
  };
  const suggested = suggestedContracts(situation);
  const asked = wanted ?? suggested;
  const offer = bestOffer(series, asked, me)!;
  situation.premium = Number(offer.premium) / 1e7; // a bigger purchase may need a dearer offer
  const contracts = Math.min(Math.max(1, asked), left(offer));
  const cost = offer.premium * BigInt(contracts);
  const pays = series.payout * BigInt(contracts);
  const lowRate = suggestedRate(situation);

  const buy = () =>
    act(
      "Buying cover",
      `Bought. You get ${tusd(pays)} test dollars if USD/${currency} is below ${rate(situation.strike)} on ${day(series.settleAt)}.`,
      () => invoke(TESTNET, COVER, account!, "buy", address(me!), u64(offer.id), u32(contracts)),
    );

  return (
    <>
      {sentence}
      <p className="today">
        A dollar buys {rate(spot.rate)} {CURRENCIES[currency]} today, so that's {money(dollars * spot.rate, currency)}.
        If the dollar falls before you're paid, you get less.
      </p>

      <div className="desk">
        <PayoffChart situation={situation} contracts={contracts} currency={currency} />

        <form className="ticket" onSubmit={(e) => { e.preventDefault(); account ? buy() : openAccount(); }}>
          <h2>
            Get ${Number(pays) / 1e7} if a dollar is below {rate(situation.strike)} on {day(series.settleAt)}
          </h2>
          {strikes.length > 1 && (
            <fieldset>
              <legend>Pays below</legend>
              {strikes.map((s) => (
                <label key={s.id}>
                  <input type="radio" name="strike" checked={s.id === series.id} onChange={() => { setSeriesId(s.id); setWanted(null); }} />
                  {rate(toRate(s.strike))}
                </label>
              ))}
            </fieldset>
          )}
          <label className="field">
            <span>Contracts, each paying ${situation.payout}</span>
            <input
              type="number" min={1} max={left(offer)} value={asked || ""}
              onChange={(e) => setWanted(Math.floor(Number(e.target.value)))}
            />
          </label>
          <p className="hint">
            {asked > left(offer)
              ? `Only ${left(offer)} are left in this offer, so that's what you'd buy.`
              : situation.strike >= spot.rate
                ? "The rate is already below this, so it pays unless the dollar rises."
                : `${asked === suggested ? "Enough" : `We suggest ${suggested}, enough`} to make up a fall to ${rate(lowRate)}, including what you pay.`}
          </p>
          <dl>
            <div><dt>You pay now</dt><dd>${tusd(cost)}</dd></div>
            <div><dt>You get if it pays</dt><dd>${tusd(pays)}</dd></div>
            <div><dt>You get if it doesn't</dt><dd>$0.00</dd></div>
          </dl>
          <button type="submit" className="primary" disabled={busy || contracts < 1}>
            {account ? `Buy cover for $${tusd(cost)}` : "Create a test account to buy"}
          </button>
          <p className="hint">
            {account
              ? `You can buy until ${dayTime(series.closeAt)}.`
              : "Free, no sign-up: it takes about 20 seconds and comes with 1,000 test dollars."}
          </p>
        </form>
      </div>

      <section className="facts">
        <h2>What you can count on</h2>
        <ul>
          <li>
            <strong>The money is already there.</strong> The seller has locked the full ${tusd(pays)} in the
            contract. Once you buy, nobody can take it out before the cover settles, including us.
          </li>
          <li>
            <strong>One price can't decide it.</strong> The contract averages {series.records} Reflector prices,
            five minutes apart and ending {dayTime(series.settleAt)}. Buying stops before the first one.
          </li>
          <li>
            <strong>No price, no loss.</strong> If prices are missing for six hours, you get back what you paid.
          </li>
          <li>
            <strong>It is all or nothing.</strong> If the dollar falls but stays above {rate(situation.strike)}, you
            lose money and the cover pays nothing.
          </li>
        </ul>
      </section>
    </>
  );
}
