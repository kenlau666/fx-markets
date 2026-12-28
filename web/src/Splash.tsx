// What a visitor sees before the Stellar libraries and the markets have arrived. Nothing here
// may import them: that is what makes the first screen quick.
import { useState } from "react";
import { Envelope, SecurityTint } from "./Envelope";
import { TopBar } from "./TopBar";

/** What was asked for before the app could do it. The app picks this up when it starts. */
export const early = { account: false };

const ACCOUNT_KEY = "fx-markets.testnet-account"; // as in account.ts
const returning = () => localStorage.getItem(ACCOUNT_KEY) !== null;

export function Splash({ failed }: { failed: boolean }) {
  const route = location.hash.slice(1);
  const [asked, setAsked] = useState(early.account);
  const start = () => { early.account = true; setAsked(true); };
  const onMarkets = route !== "mine" && !route.startsWith("record-");
  return (
    <>
      <SecurityTint />
      <TopBar page={onMarkets ? "markets" : route === "mine" ? "mine" : "record"}>
        {!returning() && <button className="quiet" disabled={asked} onClick={start}>Create a test account</button>}
      </TopBar>
      <main>
        {failed && <p className="problem">The app didn't load. Check your connection, then reload the page.</p>}
        {onMarkets && !returning() && <Hero busy={asked} onStart={start} />}
        {!failed && (onMarkets ? <ArenaLoading /> : <p className="loading">Loading from Stellar…</p>)}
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
        <button className="primary" disabled={busy} onClick={onStart}>Create a test account</button>
        <span className="hint">No sign-up, no wallet. 1,000 test dollars.</span>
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
