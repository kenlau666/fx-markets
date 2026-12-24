import { type Market, SEAL_MARGIN, SETTLE_DELAY, toRate } from "@fx-markets/client";
import { ActivityFeed } from "./ActivityFeed";
import type { ViewProps } from "./App";
import { CURRENCIES, FEE_BPS, SYMBOLS } from "./config";
import { Envelope } from "./Envelope";
import { ago, day, dayTime, gap, rate, shortTime } from "./format";
import { closedMarkets, openMarkets, wordFor } from "./market";
import { Pool } from "./Pool";
import { PriceChart } from "./PriceChart";
import type { Point } from "./rates";
import { Arrow, Ticket } from "./Ticket";
import { useBets } from "./use-bets";

const PAST_SHOWN = 4;

/** `route` is a currency code or "market-<id>". Anything else shows the first open market. */
export function MarketView({ route, ...props }: ViewProps & { route: string }) {
  const { world, account, busy, now, history, openAccount } = props;
  const linked = world.markets.get(Number(/^market-(\d+)$/.exec(route)?.[1] ?? -1));
  const open = openMarkets(world, now);
  const currency = linked?.currency ?? (route in CURRENCIES ? route : (open[0]?.currency ?? Object.keys(CURRENCIES)[0]));
  const here = (m: Market) => m.currency === currency;
  const past = closedMarkets(world, now).filter(here);
  const market = linked ?? open.find(here) ?? past[0];

  return (
    <>
      {!account && (
        <section className="hero">
          <div>
            <h1>Bet on a currency. Your pick stays sealed until betting closes.</h1>
            <p>
              Everyone can see that you bet, and how much. Nobody can see which way, so nobody can copy you.
            </p>
            <button className="primary" disabled={busy} onClick={openAccount}>Create a test account</button>
            <span className="hint">No sign-up or wallet. Comes with 1,000 test dollars.</span>
          </div>
          <Envelope state="sealed" />
        </section>
      )}

      <nav className="currencies" aria-label="Currencies">
        {Object.keys(CURRENCIES).map((c) => (
          <a key={c} href={`#${c}`} aria-current={c === currency ? "true" : undefined}>
            <Coin currency={c} />
            <span>{c}</span>
            <strong>{world.spots[c] ? rate(world.spots[c].rate) : "–"}</strong>
          </a>
        ))}
      </nav>

      {market
        ? <MarketPage key={currency} {...props} {...{ market, past }} open={open.filter(here)} points={history && (history[currency] ?? [])} />
        : <p className="empty">No {CURRENCIES[currency]} markets right now. New ones open every few hours while currencies trade.</p>}
    </>
  );
}

function MarketPage({ market: m, open, past, points, ...props }: Omit<ViewProps, "history"> & {
  market: Market; open: Market[]; past: Market[]; points: Point[] | null;
}) {
  const { world, account, now, activity } = props;
  const me = account?.publicKey() ?? null;
  const bets = useBets(m, now);
  const strike = toRate(m.strike);
  const spot = world.spots[m.currency];
  const settled = m.settlePrice > 0n ? toRate(m.settlePrice) : null;
  const shown = settled ?? spot?.rate;
  const Title = account ? "h1" : "h2";

  return (
    <div className="desk">
      <div className="market">
        <header className="market-head">
          <Coin currency={m.currency} />
          <div>
            <Title>USD/{m.currency} above or below {rate(strike)}?</Title>
            <p>{CURRENCIES[m.currency]}, {dayTime(m.settleAt)}</p>
          </div>
          <Countdown market={m} now={now} />
        </header>

        <dl className="prices">
          <div><dt>The line</dt><dd>{rate(strike)}</dd></div>
          {shown && (
            <div className={shown >= strike ? "Weaker" : "Stronger"}>
              <dt>{settled ? "It ended at" : `Reflector, ${ago(now - spot.at)}`}</dt>
              <dd>
                <Rolling text={rate(shown)} />
                <small><Arrow side={shown >= strike ? "Weaker" : "Stronger"} /> {gap(shown, strike)} {wordFor(shown >= strike ? "Weaker" : "Stronger")}</small>
              </dd>
            </div>
          )}
        </dl>

        <PriceChart
          currency={m.currency} points={points} strike={strike}
          marks={[{ at: m.closeAt, label: "Betting closed" }, { at: m.settleAt, label: "Settlement time" }]}
        />

        <nav className="rounds" aria-label="Markets on this currency">
          {past.slice(0, PAST_SHOWN).reverse().map((p) => (
            <a key={p.id} href={`#market-${p.id}`} aria-current={p.id === m.id ? "true" : undefined}>
              {p.outcome === "Weaker" || p.outcome === "Stronger" ? <Arrow side={p.outcome} /> : <i className="dot-waiting" />}
              {shortTime(p.settleAt)}
            </a>
          ))}
          {open.map((o) => (
            <a key={o.id} className="open" href={`#market-${o.id}`} aria-current={o.id === m.id ? "true" : undefined}>
              <i className="dot-live" /> {o.settleAt - now < 86_400 ? shortTime(o.settleAt) : day(o.settleAt)}
            </a>
          ))}
        </nav>

        <Pool key={m.id} {...{ market: m, bets, me, now }} />

        <section className="rules">
          <h2>What stays secret, and what doesn't</h2>
          <div>
            <p><strong>Hidden until betting closes:</strong> which way you bet, and how the pool splits. Your device locks your pick with a key that doesn't exist yet. An independent network called drand publishes it half a minute after betting closes.</p>
            <p><strong>Public from the start:</strong> your account, your stake, and when you bet.</p>
            <p><strong>If you win:</strong> your stake comes back, plus a share of the losing stakes as big as your share of the winning side. We keep {FEE_BPS / 100}% of the winnings, never of your stake. Payouts arrive by themselves.</p>
            <p><strong>If you lose:</strong> your stake goes to the winners. If nobody picked the right side, or it ends exactly on the line, everyone gets their stake back.</p>
          </div>
        </section>
      </div>

      <aside>
        <Ticket key={m.id} {...props} {...{ market: m, bets }} />
        <ActivityFeed {...{ activity, now, me }} markets={world.markets} />
      </aside>
    </div>
  );
}

export function Coin({ currency }: { currency: string }) {
  return <span className="coin" aria-hidden="true">{SYMBOLS[currency]}</span>;
}

function Countdown({ market: m, now }: { market: Market; now: number }) {
  const next = [
    { at: m.closeAt, label: "Betting closes in" },
    { at: m.closeAt + SEAL_MARGIN, label: "Seals open in" },
    { at: m.settleAt + SETTLE_DELAY, label: "Settles in" },
  ].find((s) => now < s.at);
  const left = (next?.at ?? 0) - now;
  if (m.outcome !== "Pending" || !next) return null;
  const units = [
    { value: Math.floor(left / 86_400), name: "days" },
    { value: Math.floor(left / 3600) % 24, name: "hrs" },
    { value: Math.floor(left / 60) % 60, name: "min" },
    { value: left % 60, name: "sec" },
  ];
  const parts = units[0].value ? units.slice(0, 3) : units[1].value ? units.slice(1) : units.slice(2);
  return (
    <div className={`countdown ${now < m.closeAt + SEAL_MARGIN && left <= 60 ? "last" : ""}`} role="timer">
      <p>{next.label}</p>
      <div>
        {parts.map((p) => (
          <span key={p.name}><b>{String(p.value).padStart(2, "0")}</b> {p.name}</span>
        ))}
      </div>
    </div>
  );
}

/** A number whose digits roll into place when it changes. */
function Rolling({ text }: { text: string }) {
  return (
    <span className="rolling" aria-label={text}>
      {[...text].map((c, i) => (
        <span key={i} aria-hidden="true">
          {/\d/.test(c)
            ? <span className="digit"><span style={{ translate: `0 -${Number(c) * 10}%` }}>{"0123456789".split("").map((d) => <i key={d}>{d}</i>)}</span></span>
            : c}
        </span>
      ))}
    </span>
  );
}
