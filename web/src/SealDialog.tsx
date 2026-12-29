import { type Bet, type Market, SEAL_MARGIN, type Side, claimsOpen, dueAt, payoutOf, placeOf } from "@fx-markets/client";
import { useEffect, useRef, useState } from "react";
import { announce } from "./Announcer";
import { FEE_BPS, txUrl } from "./config";
import { Envelope } from "./Envelope";
import { countdown, dayTime, dollars, rate } from "./format";
import { sfx } from "./sfx";
import { betState } from "./bet-state";
import { type Progress, betProgress, sealingProgress } from "./progress";
import { type Sealing, pickStage, sealingState } from "./sealing";
import { Outcome } from "./Ticket";
import { Track } from "./Track";
import { inAll, lineOf, sideOf } from "./words";

/**
 * The moment a pick is sealed: it goes in the envelope, the wax lands, and the bet goes to
 * Stellar. Left open, it follows the bet: betting closes, the seal opens, the market settles.
 */
export function SealDialog({ sealing, market: m, mine, now, onClose }: {
  sealing: Sealing; market: Market; mine: Bet[]; now: number; onClose: () => void;
}) {
  const { side, stake, commitment, asks, approved, hash, error } = sealing;
  const place = placeOf(side, m.currency);
  const [word, line] = [sideOf(m, place), lineOf(m)];
  const state = sealingState(sealing, mine);
  const placed = state === "placed";
  const onChain = mine.find((b) => b.commitment === commitment);
  const dialog = useRef<HTMLDialogElement>(null);
  const [ciphertext, setCiphertext] = useState("");
  const pending = state === "sending";
  const late = pending && asks && !approved && now >= m.closeAt; // the contract would refuse it
  const stage = placed ? pickStage(m, now) : "sealed";

  // Until the bet itself has loaded, all that is known of it is that it is on the chain.
  const progress: Progress = state !== "placed" ? sealingProgress(sealing, state)
    : onChain ? betProgress(m, betState(m, onChain, now, FEE_BPS, "unknown"), now) : { done: stage === "readable" ? 3 : 2 };

  useEffect(() => { dialog.current?.showModal(); sfx.seal(); }, []);
  useEffect(() => {
    if (state === "placed" && now < m.closeAt) {
      announce("Pick sealed", { sub: "It's on the chain. Nobody can read it." });
      sfx.sealed();
    }
    if (state === "failed") sfx.failed();
  }, [state]);
  useEffect(() => {
    if (onChain) setCiphertext(new TextDecoder().decode(onChain.sealed).split("\n").slice(1, -2).join(""));
  }, [onChain?.id]);

  return (
    <dialog
      ref={dialog} className="moment" aria-labelledby="seal-title"
      onCancel={(e) => pending && e.preventDefault()} onClose={onClose}
    >
      {state === "failed" || stage === "readable" ? <Envelope state="open" place={place} /> : <Envelope state="sealing" place={place} />}
      <div role="status">
        <h2 id="seal-title">
          {state === "failed" ? "The bet didn't go through" : state === "unsure" ? "Still waiting for Stellar"
            : placed ? { sealed: "Your pick is sealed", closed: "Betting has closed", readable: m.outcome === "Pending" ? "Your pick is open" : <Outcome market={m} /> }[stage] : `Sealing ${word}${line === null ? "" : ` ${rate(line)}`}`}
        </h2>
        <p>
          {state === "failed" ? error!.text
            : state === "unsure" ? "The network hasn't confirmed this bet, so it may or may not have gone in. Your pick is saved in this browser, and we keep checking. Don't bet again yet: if it's in, it will show up here and under My bets."
            : placed ? {
              sealed: `Nobody can read it until ${dayTime(m.closeAt)}, when every seal on this market opens by itself. You don't need to come back.`,
              closed: `Still sealed. The key to every pick arrives in ${countdown(m.closeAt + SEAL_MARGIN - now)}.`,
              readable: m.outcome === "Pending"
                ? `Everyone can now see that you picked ${word}. The market settles after ${dayTime(dueAt(m))}, and winners are paid without coming back.`
                : [resultOf(m, side, stake, now), claimsOpen(m, now) && inAll(m, mine.filter((b) => b.marketId === m.id), FEE_BPS)].filter(Boolean).join(" "),
            }[stage]
              : late ? "Betting closed before you approved this. Say no in Varial: it can't go in any more, and your money stays where it is."
              : approved || !asks ? `${asks ? "Approved. " : ""}Sending the envelope and ${dollars(stake)} to Stellar…`
                : `Your pick is locked on this device. Now approve the bet in Varial. It gets ${dollars(stake)} and the sealed pick, never your side.`}
        </p>
      </div>
      <Track market={m} progress={progress} now={now} asks={asks} />
      {placed && stage !== "readable" && ciphertext && (
        <figure>
          <figcaption>Your pick, as everyone else sees it</figcaption>
          <code>{ciphertext.slice(-168)}</code>
        </figure>
      )}
      <div className="moment-actions">
        {hash && <a href={txUrl(hash)} target="_blank" rel="noreferrer">See the transaction</a>}
        {!pending && <button className="primary" autoFocus onClick={() => dialog.current?.close()}>{placed ? (stage === "closed" ? "Watch the seals open" : "Done") : state === "unsure" ? "Close" : "Go back"}</button>}
      </div>
    </dialog>
  );
}

/** How it went, once the market has settled. */
function resultOf(m: Market, side: Side, stake: bigint, now: number): string {
  const word = sideOf(m, placeOf(side, m.currency));
  if (!claimsOpen(m, now)) return `You picked ${word}. Payouts start when every pick is open.`;
  const amount = payoutOf(m, { stake, pick: side }, FEE_BPS);
  if (amount === 0n) return `You picked ${word}, so your ${dollars(stake)} goes to the winners.`;
  if (m.outcome !== side) return `You get your ${dollars(stake)} back.`;
  return `You picked ${word}, and won ${dollars(amount - stake)}. With your stake, ${dollars(amount)} goes to your account.`;
}
