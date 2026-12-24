import { type Market, type Side, loadBets, toRate } from "@fx-markets/client";
import { useEffect, useRef, useState } from "react";
import { MARKETS, txUrl } from "./config";
import { Envelope } from "./Envelope";
import { dayTime, dollars, rate } from "./format";
import { wordFor } from "./market";

export interface Sealing {
  market: Market;
  side: Side;
  stake: bigint;
  placed?: { betId: number; hash: string };
  error?: string;
}

/** The moment a pick is sealed: it goes in the envelope, the wax lands, and the bet goes to Stellar. */
export function SealDialog({ sealing, onClose }: { sealing: Sealing; onClose: () => void }) {
  const { market: m, side, stake, placed, error } = sealing;
  const dialog = useRef<HTMLDialogElement>(null);
  const [ciphertext, setCiphertext] = useState("");
  const pending = !placed && !error;

  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    if (!placed) return;
    loadBets(MARKETS, [{ marketId: m.id, id: placed.betId }]).then(
      ([b]) => b && setCiphertext(new TextDecoder().decode(b.sealed).split("\n").slice(1, -2).join("")),
      () => {}, // only an illustration
    );
  }, [placed?.hash]);

  return (
    <dialog
      ref={dialog} className="moment" aria-labelledby="seal-title"
      onCancel={(e) => pending && e.preventDefault()} onClose={onClose}
    >
      {error ? <Envelope state="open" side={side} /> : <Envelope state="sealing" side={side} />}
      <div role="status">
        <h2 id="seal-title">
          {error ? "The bet didn't go through" : placed ? "Your pick is sealed" : `Sealing ${wordFor(side)} ${rate(toRate(m.strike))}`}
        </h2>
        <p>
          {error ? error
            : placed ? `Nobody can read it until ${dayTime(m.closeAt)}, when every seal on this market opens by itself. You don't need to come back.`
              : `Your pick is locked on this device. Sending the envelope and ${dollars(stake)} to Stellar…`}
        </p>
      </div>
      {placed && ciphertext && (
        <figure>
          <figcaption>Your pick, as everyone else sees it</figcaption>
          <code>{ciphertext.slice(-168)}</code>
        </figure>
      )}
      <div className="moment-actions">
        {placed && <a href={txUrl(placed.hash)} target="_blank" rel="noreferrer">See the transaction</a>}
        {!pending && <button className="primary" autoFocus onClick={() => dialog.current?.close()}>{error ? "Go back" : "Done"}</button>}
      </div>
    </dialog>
  );
}
