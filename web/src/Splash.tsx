// What a visitor sees before the Stellar libraries and the markets have arrived. Nothing here
// may import them: that is what makes the first screen quick.
import { useState } from "react";
import { Envelope, SecurityTint } from "./Envelope";
import { TopBar, pageOf } from "./TopBar";

/** What was asked for before the app could do it. The app picks this up when it starts. */
export const early = { connect: false };

/** Set once a wallet has been connected in this browser. */
export const CONNECTED_KEY = "fx-markets.wallet";
export const returning = () => localStorage.getItem(CONNECTED_KEY) !== null;

export function Splash({ failed }: { failed: boolean }) {
  const page = pageOf(location.hash.slice(1));
  const [asked, setAsked] = useState(early.connect);
  const start = () => { early.connect = true; setAsked(true); };
  const onMarkets = page === "markets";
  return (
    <>
      <SecurityTint />
      <TopBar page={page}>
        {!returning() && <button className="quiet" disabled={asked} onClick={start}>Connect wallet</button>}
      </TopBar>
      <main>
        {failed && <p className="problem">The app didn't load. Check your connection, then reload the page.</p>}
        {onMarkets && !returning() && <Hero busy={asked} onStart={start} />}
        {!failed && (onMarkets ? <ArenaLoading /> : <p className="loading">{page === "video" ? "Loading…" : "Loading from Stellar…"}</p>)}
      </main>
    </>
  );
}

export function Hero({ busy, onStart }: { busy: boolean; onStart: () => void }) {
  return (
    <section className="hero">
      <h1><span><b className="Weaker">Above</b> or <b className="Stronger">below?</b></span> Your pick stays sealed.</h1>
      <div>
        <p>Bet on where a currency goes next. Nobody can see your side, or copy it, until betting closes.</p>
        <button className="primary" disabled={busy} onClick={onStart}>Connect wallet</button>
        <span className="hint">Varial (formerly Freighter), on testnet. We give you 1,000 test dollars.</span>
      </div>
    </section>
  );
}

export function ArenaLoading() {
  return (
    <section className="ticket loading-arena" aria-busy="true">
      <div className="ring">
        <div className="side Weaker"><b>Above</b></div>
        <div className="side Stronger"><b>Below</b></div>
        <div className="pool"><Envelope state="sealed" /><p>Loading markets from Stellar…</p></div>
      </div>
    </section>
  );
}
