import { type Market, SEAL_MARGIN } from "@fx-markets/client";
import { useEffect, useRef, useState } from "react";
import { announce } from "./Announcer";
import { say } from "./audio";
import { sfx } from "./sfx";
import type { ShownBet } from "./use-bets";

const LEAD_MS = 1300; // the announcement comes first
const SHOW_MS = 4200; // for all the seals together
const STEP_MS = { min: 90, max: 620 };
const PATIENCE_MS = 6000; // for seals that are slow to decrypt, or that hold no pick

export interface Opening {
  /** The bets, with a pick only once its seal has broken on screen. */
  bets: ShownBet[];
  /** The bet whose seal broke last, while the opening is running. */
  latest?: ShownBet;
  running: boolean;
  /** Has every pick been shown? */
  done: boolean;
  replay: () => void;
}

/**
 * Break the seals one at a time, so that you can watch the sides add up. Only for someone who
 * was here before they opened, or who asks to see it again: anyone else sees the result at once.
 * It holds picks back for show. It can't show one early, because `bets` doesn't have it.
 */
export function useOpening(m: Market, bets: ShownBet[], now: number): Opening {
  const keyOut = now >= m.closeAt + SEAL_MARGIN;
  const [shown, setShown] = useState(keyOut ? Infinity : 0);
  const [run, setRun] = useState(0); // 0: not started
  const [impatient, setImpatient] = useState(false);
  const waiting = keyOut && shown === 0 && run === 0;
  const ready = bets.length > 0 && bets.length >= m.bets && bets.every((b) => b.side);

  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setImpatient(true), PATIENCE_MS);
    return () => clearTimeout(timer);
  }, [waiting]);
  useEffect(() => {
    if (waiting && (ready || (impatient && bets.some((b) => b.side)))) setRun(1);
  }, [waiting, ready, impatient, bets]);

  const total = useRef(0);
  total.current = bets.length;
  useEffect(() => {
    if (!run) return;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    announce("Seals open", { sub: "One key opens every pick" });
    say("Seals open!");
    sfx.open();
    if (calm) { setShown(Infinity); return; }
    setShown(0);
    const n = total.current;
    const step = Math.min(STEP_MS.max, Math.max(STEP_MS.min, SHOW_MS / n));
    const timers = Array.from({ length: n }, (_, i) =>
      setTimeout(() => { setShown(i + 1); if (step > 150 || i % 3 === 0) sfx.crack(i); }, LEAD_MS + i * step));
    timers.push(setTimeout(() => setShown(Infinity), LEAD_MS + n * step + 700)); // whatever comes later just opens
    return () => timers.forEach(clearTimeout);
  }, [run]);

  const visible = bets.map((b, i) => (i < shown ? b : { ...b, side: undefined }));
  return {
    bets: visible,
    latest: Number.isFinite(shown) ? visible[shown - 1] : undefined,
    running: run > 0 && Number.isFinite(shown),
    done: ready && visible.every((b) => b.side),
    replay: () => setRun((r) => r + 1),
  };
}
