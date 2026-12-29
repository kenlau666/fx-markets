import { type Bet, type Market, SEAL_MARGIN, pairOf, placeOf } from "@fx-markets/client";
import { useEffect, useRef } from "react";
import { announce } from "./Announcer";
import { say } from "./audio";
import { FEE_BPS } from "./config";
import { clock, dollars, rate } from "./format";
import { setIntensity } from "./music";
import { sfx } from "./sfx";
import { endedOf, labelOf, lineOf, netOf } from "./words";

/** Call out what happens on this market while you watch. Nothing that was already over when you came. */
export function useMoments(m: Market, now: number, mine: Bet[]) {
  const left = m.closeAt - now;
  const closed = left <= 0;
  const line = lineOf(m);
  const before = useRef({ left, closed, line, outcome: m.outcome });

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
    const had = before.current.line;
    before.current.line = line;
    if (line === null || had !== null || m.outcome !== "Pending") return;
    announce(`It starts at ${rate(line)}`, { sub: `Up or down from there at ${clock(m.settleAt)} UTC` });
    sfx.arrive();
  }, [line]);

  useEffect(() => {
    if (m.outcome === before.current.outcome) return;
    before.current.outcome = m.outcome;
    if (m.outcome === "Pending") return;
    const price = endedOf(m, pairOf(m.currency)) ?? "No price came";
    if (m.outcome === "Void") {
      announce("Stakes go back", { sub: price });
      sfx.settled();
      return;
    }
    const place = placeOf(m.outcome, m.currency);
    const text = `${labelOf(m, place)} wins`;
    // What your picks here come to, if the chain has them all.
    const net = netOf(m, mine, FEE_BPS) ?? 0n;
    const lost = net < 0n;
    announce(text, { sub: lost ? `${price}. You lost ${dollars(-net)}` : price, tone: place });
    say(`${text}!`);
    sfx.settled();
    if (lost) setTimeout(sfx.lose, 900);
  }, [m.outcome]);
}
