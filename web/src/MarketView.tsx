import { type Market, SETTLE_DELAY, isQuick, toRate } from "@fx-markets/client";
import { ActivityFeed } from "./ActivityFeed";
import type { ViewProps } from "./App";
import { FEE_BPS } from "./config";
import { clock, countdown, day, rate, shortTime } from "./format";
import { closedMarkets, openMarkets, quickMarket, strangersMarkets } from "./market";
import { PhoneNotice } from "./PhoneNotice";
import { PriceChart } from "./PriceChart";
import type { Point } from "./rates";
import { Arrow, Ticket } from "./Ticket";

const PAST_SHOWN = 4;

/** One market, by its number. */
export function MarketView({ id, ...props }: ViewProps & { id: number }) {
  const { world, now, history } = props;
  const market = world.markets.get(id);
  const quick = quickMarket(world, now);
  const here = (m: Market) => m.currency === market?.currency;
  const past = closedMarkets(world, now).filter((m) => market && here(m) && isQuick(m) === isQuick(market));
  const others = [...(quick ? [quick] : []), ...openMarkets(world, now), ...strangersMarkets(world, now)].filter(here);
  return (
    <>
      <div className="choose">
        <a className="button quiet" href="#">All markets</a>
        {quick && quick.id !== id && <QuickStrip market={quick} now={now} />}
      </div>
      {market
        ? <MarketPage key={market.currency} {...props} {...{ market, past }} open={others} points={history && (history[market.currency] ?? [])} />
        : <p className="empty">There is no market {id} here. It may be on a currency this app doesn't show.</p>}
    </>
  );
}

function MarketPage({ market: m, open, past, points, ...props }: Omit<ViewProps, "history"> & {
  market: Market; open: Market[]; past: Market[]; points: Point[] | null;
}) {
  const { world, account, now, activity } = props;
  return (
    <>
      {!account && <PhoneNotice />}
      <Ticket key={m.id} {...props} market={m} />
      <div className="desk">
        <div className="market">
          <nav className="rounds" aria-label="Markets on this currency">
            {past.slice(0, PAST_SHOWN).reverse().map((p) => (
              <a key={p.id} href={`#market-${p.id}`} aria-current={p.id === m.id ? "true" : undefined}>
                {p.outcome === "Weaker" || p.outcome === "Stronger" ? <Arrow side={p.outcome} /> : <i className="dot-waiting" />}
                {shortTime(p.settleAt)}
              </a>
            ))}
            {open.map((o) => (
              <a key={o.id} className="open" href={`#market-${o.id}`} aria-current={o.id === m.id ? "true" : undefined}>
                <i className="dot-live" /> {isQuick(o) ? `Quick, ${clock(o.settleAt)}` : o.settleAt - now < 86_400 ? shortTime(o.settleAt) : day(o.settleAt)}
                {!isQuick(o) && !world.house.has(o.id) && " (not ours)"}
              </a>
            ))}
          </nav>
          <PriceChart
            currency={m.currency} points={points} strike={toRate(m.strike)}
            marks={[{ at: m.closeAt, label: "Betting closed" }, { at: m.settleAt, label: "Settlement time" }]}
          />
          <details className="rules">
            <summary>What stays secret, who gets paid, and when to bet</summary>
            <div>
              <p><strong>Hidden until betting closes:</strong> which way you bet, and how the pool splits. Your device locks your pick with a key that doesn't exist yet. An independent network called drand publishes it half a minute after betting closes.</p>
              <p><strong>Public from the start:</strong> your account, your stake, and when you bet. So bet early: if the rate is far from the line when you bet, your side is easy to guess.</p>
              <p><strong>If you win:</strong> your stake comes back, plus a share of the losing stakes as big as your share of the winning side. We keep {FEE_BPS / 100}% of the winnings, never of your stake. Payouts arrive by themselves.</p>
              <p><strong>If you lose:</strong> your stake goes to the winners. If nobody picked the right side, or it ends exactly on the line, everyone gets their stake back.</p>
            </div>
          </details>
        </div>
        <ActivityFeed {...{ activity, now }} me={account?.publicKey() ?? null} markets={world.markets} />
      </div>
    </>
  );
}

/** The way to the round in play now, from any other market. */
function QuickStrip({ market: m, now }: { market: Market; now: number }) {
  const paid = m.settleAt + SETTLE_DELAY + 60;
  return (
    <a className="quick strip" href={`#market-${m.id}`}>
      <strong className="flash">Quick round</strong>
      <span>
        USD/{m.currency} above or below {rate(toRate(m.strike))}. Bet within {countdown(m.closeAt - now)}, see who won in about {Math.ceil((paid - now) / 60)} minutes.
      </span>
      <span className="button primary">Play</span>
    </a>
  );
}
