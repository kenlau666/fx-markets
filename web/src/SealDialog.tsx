import { type Bet, toRate } from "@fx-markets/client";
import { useEffect, useRef, useState } from "react";
import { txUrl } from "./config";
import { Envelope } from "./Envelope";
import { dayTime, dollars, rate } from "./format";
import { wordFor } from "./market";
import { type Sealing, sealingState } from "./sealing";

/** The moment a pick is sealed: it goes in the envelope, the wax lands, and the bet goes to Stellar. */
export function SealDialog({ sealing, mine, onClose }: { sealing: Sealing; mine: Bet[]; onClose: () => void }) {
  const { market: m, side, stake, commitment, hash, error } = sealing;
  const state = sealingState(sealing, mine);
  const placed = state === "placed";
  const onChain = mine.find((b) => b.commitment === commitment);
  const dialog = useRef<HTMLDialogElement>(null);
  const [ciphertext, setCiphertext] = useState("");
  const pending = state === "sending";

  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    if (onChain) setCiphertext(new TextDecoder().decode(onChain.sealed).split("\n").slice(1, -2).join(""));
  }, [onChain?.id]);

  return (
    <dialog
      ref={dialog} className="moment" aria-labelledby="seal-title"
      onCancel={(e) => pending && e.preventDefault()} onClose={onClose}
    >
      {state === "failed" ? <Envelope state="open" side={side} /> : <Envelope state="sealing" side={side} />}
      <div role="status">
        <h2 id="seal-title">
          {state === "failed" ? "The bet didn't go through" : state === "unsure" ? "Still waiting for Stellar"
            : placed ? "Your pick is sealed" : `Sealing ${wordFor(side)} ${rate(toRate(m.strike))}`}
        </h2>
        <p>
          {state === "failed" ? error!.text
            : state === "unsure" ? "The network hasn't confirmed this bet, so it may or may not have gone in. Your pick is saved in this browser, and we keep checking. Don't bet again yet: if it's in, it will show up here and under My bets."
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
        {hash && <a href={txUrl(hash)} target="_blank" rel="noreferrer">See the transaction</a>}
        {!pending && <button className="primary" autoFocus onClick={() => dialog.current?.close()}>{placed ? "Done" : state === "unsure" ? "Close" : "Go back"}</button>}
      </div>
    </dialog>
  );
}
