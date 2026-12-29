import { type Bet, type Market, SEAL_MARGIN, pairOf, payoutOf, placeOf, settleRate, strikeRate } from "@fx-markets/client";
import { useEffect, useRef } from "react";
import { announce } from "./Announcer";
import { say } from "./audio";
import { FEE_BPS } from "./config";
import { dollars, rate } from "./format";
import { setIntensity } from "./music";
import { sfx } from "./sfx";

/** Call out what happens on this market while you watch. Nothing that was already over when you came. */
export function useMoments(m: Market, now: number, mine: Bet[]) {
  const left = m.closeAt - now;
  const closed = left <= 0;
  const before = useRef({ left, closed, outcome: m.outcome });

  useEffect(() => {
    if (before.current.left > 60 && left <= 60 && left > 10) {
      announce("Last minute", { sub: "Then every pick is final" });
      sfx.lastMinute();
    }
    if (left > 0 && left <= 10) sfx.tick(left <= 3);
    const toKey = left + SEAL_MARGIN;
    if (closed && toKey > 0 && toKey <= 12) sfx.heart();
    before.current.left = left;
    setIntensity(closed ? 0 : left <= 60 ? 2 : 1);
  }, [left]);
  useEffect(() => () => setIntensity(1), []);

  useEffect(() => {
    if (!closed || before.current.closed) return;
    before.current.closed = true;
    announce("Betting closed", { sub: `The key to every seal comes in ${SEAL_MARGIN} seconds` });
    say("Betting closed!");
    sfx.closed();
  }, [closed]);

  useEffect(() => {
    if (m.outcome === before.current.outcome) return;
    before.current.outcome = m.outcome;
    if (m.outcome === "Pending") return;
    const price = m.settlePrice > 0n ? `${pairOf(m.currency)} ended at ${rate(settleRate(m), strikeRate(m))}` : "No price came";
    if (m.outcome === "Void") {
      announce("Stakes go back", { sub: price });
      sfx.settled();
      return;
    }
    const place = placeOf(m.outcome, m.currency);
    const text = place === "above" ? "Above wins" : "Below wins";
    // What your picks here get, if this browser or the chain knows them all.
    const picks = mine.filter((b) => b.pick);
    const lost = picks.length > 0 && picks.length === mine.length && picks.every((b) => payoutOf(m, b, FEE_BPS) === 0n);
    const stakes = picks.reduce((n, b) => n + b.stake, 0n);
    announce(text, { sub: lost ? `${price}. You lost ${dollars(stakes)}` : price, tone: place });
    say(`${text}!`);
    sfx.settled();
    if (lost) setTimeout(sfx.lose, 900);
  }, [m.outcome]);
}
