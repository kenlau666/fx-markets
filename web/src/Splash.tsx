// What a visitor sees before the Stellar libraries and the markets have arrived. Nothing here
// may import them: that is what makes the first screen quick.
import { useState } from "react";
import { Envelope, SecurityTint } from "./Envelope";
import { startLabel } from "./phone";
import { TopBar, marketIn, pageOf } from "./TopBar";

/** What was asked for before the app could do it. The app picks this up when it starts. */
export const early = { connect: false };

/** Set once a wallet has been connected in this browser. */
export const CONNECTED_KEY = "fx-markets.wallet";
export const returning = () => localStorage.getItem(CONNECTED_KEY) !== null;

export function Splash({ failed }: { failed: boolean }) {
  const route = location.hash.slice(1);
  const page = pageOf(route);
  const [asked, setAsked] = useState(early.connect);
  const start = () => { early.connect = true; setAsked(true); };
  return (
    <>
      <SecurityTint />
      <TopBar page={page}>
        {!returning() && <button className="quiet" disabled={asked} onClick={start}>{startLabel()}</button>}
      </TopBar>
      <main>
        {failed && <p className="problem">The app didn't load. Check your connection, then reload the page.</p>}
        {!failed && (page === "markets" ? <MarketsLoading route={route} /> : <p className="loading">{page === "video" ? "Loading…" : "Loading from Stellar…"}</p>)}
      </main>
    </>
  );
}

/** What this is and how it goes, for a first visit. The wallet comes last, when there is something to bet. */
export function Hero() {
  return (
    <section className="hero">
      <h1><span><b className="above">Up</b> or <b className="below">down?</b></span> Your pick stays sealed.</h1>
      <ol>
        <li>Will the dollar go up or down? Pick a side.</li>
        <li>Seal it. Nobody can see your side, or copy it.</li>
        <li>Betting closes, the round starts, and winners are paid.</li>
      </ol>
    </section>
  );
}

/** The board or the market this address leads to, while either is on its way. */
export function MarketsLoading({ route }: { route: string }) {
  if (marketIn(route) !== null) return <ArenaLoading />;
  return (
    <>
      {!returning() && <Hero />}
      <section className="quick featured loading-arena" aria-busy="true">
        <div className="side above"><b>Up</b></div>
        <div className="side below"><b>Down</b></div>
        <div className="featured-wait"><Envelope state="sealed" /><p>Loading markets from Stellar…</p></div>
      </section>
      <ul className="cards" aria-hidden="true">{Array.from({ length: 8 }, (_, i) => <li key={i} className="card blank" />)}</ul>
    </>
  );
}

function ArenaLoading() {
  return (
    <section className="ticket loading-arena" aria-busy="true">
      <div className="ring">
        <div className="side above"><b>Up</b></div>
        <div className="side below"><b>Down</b></div>
        <div className="pool"><Envelope state="sealed" /><p>Loading markets from Stellar…</p></div>
      </div>
    </section>
  );
}
