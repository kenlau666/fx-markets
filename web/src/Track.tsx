import { type Market, SEAL_MARGIN } from "@fx-markets/client";
import { clock, day } from "./format";
import { PAID_AFTER, type Progress } from "./progress";

const ENDS = { paid: "Paid", back: "Stake back", lost: "Lost", owed: "Ready to collect" };

/** The same four steps wherever a bet is shown. */
export function Track({ market: m, progress: { done, end }, now, asks }: { market: Market; progress: Progress; now: number; asks: boolean }) {
  const at = (t: number) => (t - now < 72_000 ? `${clock(t)} UTC` : day(t));
  const stopped = end === "failed" || end === "unsure";
  const steps = [
    asks ? { name: done ? "Approved" : "Approve", note: done ? "in Varial" : "now, in Varial" }
      : { name: done ? "Locked" : "Locking", note: "on this device" },
    { name: "Sealed", note: done === 1 ? "sending to Stellar" : "on Stellar" },
    { name: "Picks open", note: done > 2 ? "for everyone" : at(m.closeAt + SEAL_MARGIN) },
    end && !stopped ? { name: ENDS[end], note: "" } : { name: "Winners paid", note: `about ${at(m.settleAt + PAID_AFTER)}` },
  ];
  return (
    <ol className="track" aria-label="How far this bet is">
      {steps.map((s, i) => {
        const state = i < done ? (i === 3 && end === "lost" ? "done lost" : "done") : i > done ? "" : stopped ? "stopped" : "now";
        return (
          <li key={i} className={state} aria-current={i === done && !stopped ? "step" : undefined}>
            <strong>{s.name}</strong>
            {i === done && end === "unsure" ? <span>not confirmed</span> : i === done && end === "failed" ? <span>stopped here</span> : s.note && <span>{s.note}</span>}
          </li>
        );
      })}
    </ol>
  );
}
