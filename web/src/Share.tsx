import type { Bet, Market } from "@fx-markets/client";
import { useState } from "react";
import { FEE_BPS } from "./config";
import { winInWords } from "./win-text";

/** Opens the device's own share sheet, or copies the text and link where there is none. */
export function ShareWin({ market, bets, className }: { market: Market; bets: Bet[]; className?: string }) {
  const [state, setState] = useState<"ready" | "copied" | "refused">("ready");
  const text = winInWords(market, bets, FEE_BPS);
  if (!text) return null;
  const url = `${location.origin}${location.pathname}#market-${market.id}`;
  const share = async () => {
    try {
      if (navigator.share) await navigator.share({ text, url });
      else {
        await navigator.clipboard.writeText(`${text} ${url}`);
        setState("copied");
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") setState("refused"); // closing the sheet isn't a failure
    }
  };
  if (state === "refused") return <input className="record-link" readOnly value={`${text} ${url}`} aria-label="Text to share" onFocus={(e) => e.target.select()} />;
  return <button className={className} onClick={share}>{state === "copied" ? "Copied" : "Share this win"}</button>;
}
