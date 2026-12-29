import { type Side, pairOf, placeOf } from "@fx-markets/client";
import { useEffect, useRef, useState } from "react";
import { say } from "./audio";
import { SYMBOLS } from "./config";
import { Envelope } from "./Envelope";
import { dollars } from "./format";
import type { Win } from "./picks";
import { sfx } from "./sfx";
import { ShareWin } from "./Share";
import { endedOf, onBothSides } from "./words";

const COINS = 26;
const COUNT_MS = 1100;

/** Shown once for each market won, after its money has arrived. */
export function WinDialog({ market: m, bets, net, onClose }: Win & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const stake = bets.reduce((n, b) => n + b.stake, 0n);
  const right = bets.find((b) => b.pick === m.outcome)!;
  const shown = useCountUp(net);
  useEffect(() => { dialog.current?.showModal(); sfx.win(); say("You win!"); }, []);

  return (
    <dialog ref={dialog} className="moment win" aria-labelledby="win-title" onClose={onClose}>
      <div className="coins" aria-hidden="true">
        {Array.from({ length: COINS }, (_, i) => (
          <span key={i} className="coin" style={coinPath(i)}>{SYMBOLS[m.currency]}</span>
        ))}
      </div>
      <Envelope state="open" place={placeOf(m.outcome as Side, m.currency)} seed={right.sealed} />
      <h2 id="win-title">You won <span className="win-amount" aria-label={dollars(net)}>{dollars(shown)}</span></h2>
      <p>
        {endedOf(m, pairOf(m.currency))}{onBothSides(bets) ? `. You bet on both sides, and staked ${dollars(stake)} in all. ` : `, as you said. With your ${dollars(stake)} stake back, that's `}
        {dollars(stake + net)}{onBothSides(bets) ? " came back, and is" : ","} already in your account.
      </p>
      <div className="moment-actions">
        <ShareWin market={m} bets={bets} />
        <button className="primary" autoFocus onClick={() => dialog.current?.close()}>Done</button>
      </div>
    </dialog>
  );
}

/** Counts up to `target` once, or starts there if the reader prefers less motion. */
function useCountUp(target: bigint): bigint {
  const [shown, setShown] = useState(() => (matchMedia("(prefers-reduced-motion: reduce)").matches ? target : 0n));
  useEffect(() => {
    if (shown === target) return;
    const start = performance.now();
    let frame = requestAnimationFrame(function step(t) {
      const progress = Math.min(1, Math.max(0, (t - start) / COUNT_MS));
      const eased = 1 - (1 - progress) ** 3;
      setShown(progress === 1 ? target : BigInt(Math.round((Number(target) * eased) / 1e5)) * 100_000n);
      if (progress < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return shown;
}

/** Spread the coins evenly in a fan, without a random number per render. */
function coinPath(i: number): React.CSSProperties {
  const angle = ((i * 137.5) % 360) * (Math.PI / 180);
  const reach = 130 + ((i * 53) % 150);
  return {
    "--dx": `${Math.round(Math.cos(angle) * reach)}px`,
    "--dy": `${Math.round(Math.sin(angle) * reach - 90)}px`,
    "--spin": `${((i * 97) % 720) - 360}deg`,
    animationDelay: `${(i % 7) * 35}ms`,
  } as React.CSSProperties;
}
