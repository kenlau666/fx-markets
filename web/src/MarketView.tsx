import { type Market, SETTLE_DELAY, isQuick, toRate } from "@fx-markets/client";
import { useRef } from "react";
import { ActivityFeed } from "./ActivityFeed";
import type { ViewProps } from "./App";
import { CURRENCIES, FEE_BPS } from "./config";
import { ago, clock, countdown, day, dayTime, rate, shortTime } from "./format";
import { type World, closedMarkets, openMarkets, quickMarket, strangersMarkets, whyNoQuickMarket } from "./market";
import { Coin } from "./numbers";
import { PriceChart } from "./PriceChart";
import type { Point } from "./rates";
import { Hero } from "./Splash";
import { Arrow, Ticket } from "./Ticket";

const PAST_SHOWN = 4;

/** `route` is a currency code or "market-<id>". Anything else shows the quick market, or the next to settle. */
export function MarketView({ route, ...props }: ViewProps & { route: string }) {
  const { world, account, busy, now, history, openAccount } = props;
  const linked = world.markets.get(Number(/^market-(\d+)$/.exec(route)?.[1] ?? -1));
  const quick = quickMarket(world, now);
  const open = openMarkets(world, now);
  // Whatever this address first showed stays on screen, so a market you are watching doesn't
  // give way to the next one just as its seals open.
  const kept = useRef<{ route: string; id: number } | null>(null);
  const stay = kept.current?.route === route ? world.markets.get(kept.current.id) : undefined;
  const first = route in CURRENCIES ? undefined : (quick ?? open[0]);
  const currency = (linked ?? stay ?? first)?.currency ?? (route in CURRENCIES ? route : Object.keys(CURRENCIES)[0]);
  const here = (m: Market) => m.currency === currency;
  const closed = closedMarkets(world, now).filter(here);
  const market = linked ?? stay ?? first ?? open.find(here) ?? closed.find((m) => !isQuick(m)) ?? closed[0];
  if (market) kept.current = { route, id: market.id };
  const past = closed.filter((m) => market && isQuick(m) === isQuick(market));
  const others = [...(quick ? [quick] : []), ...open, ...strangersMarkets(world, now)].filter(here);

  return (
    <>
      {!account && <Hero busy={busy} onStart={openAccount} />}

      <div className="choose">
        {quick ? <QuickStrip market={quick} shown={market} now={now} /> : <NoQuickStrip world={world} now={now} />}

        <nav className="currencies" aria-label="Currencies">
          {Object.keys(CURRENCIES).map((c) => (
            <a key={c} href={`#${c}`} aria-current={c === currency ? "true" : undefined}>
              <Coin currency={c} />
              <span>{c}</span>
              <strong>{world.spots[c] ? rate(world.spots[c].rate) : "–"}</strong>
            </a>
          ))}
        </nav>
      </div>

      {market
        ? <MarketPage key={currency} {...props} {...{ market, past }} open={others} points={history && (history[currency] ?? [])} />
        : <p className="empty">No {CURRENCIES[currency]} markets right now. New ones open every few hours while currencies trade.</p>}
    </>
  );
}

function MarketPage({ market: m, open, past, points, ...props }: Omit<ViewProps, "history"> & {
  market: Market; open: Market[]; past: Market[]; points: Point[] | null;
}) {
  const { world, account, now, activity } = props;
  return (
    <>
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

/** The way in for someone with a quarter of an hour. Only offered while the keeper is on time. */
function QuickStrip({ market: m, shown, now }: { market: Market; shown?: Market; now: number }) {
  const paid = m.settleAt + SETTLE_DELAY + 60;
  const here = m.id === shown?.id;
  return (
    <a className="quick" href={`#market-${m.id}`} aria-current={here ? "true" : undefined}>
      <strong>Quick round</strong>
      <span>
        {!here && <>USD/{m.currency} above or below {rate(toRate(m.strike))}. </>}
        Bet within {countdown(m.closeAt - now)}, see who won in about {Math.ceil((paid - now) / 60)} minutes.
      </span>
      {!here && <span className="button primary">Play</span>}
    </a>
  );
}

/** Says no more than the app can tell from the chain and the clock. */
function NoQuickStrip({ world, now }: { world: World; now: number }) {
  const reason = whyNoQuickMarket(world, now);
  return (
    <p className="quick none">
      <strong>No quick market right now</strong>
      <span>
          {reason.why === "shut" ? `Currency markets are shut, so rates stand still. Quick markets should be back soon after ${dayTime(reason.until)}.`
            : reason.why === "late" ? `Our keeper, which opens them, is running late. Prices last reached testnet ${ago(now - world.copiedAt)}. They come back once it has caught up.`
              : "A new one opens every ten minutes, except when no currency is moving, or while our keeper hands over to its next run. A handover takes up to about half an hour."}
      </span>
    </p>
  );
}
