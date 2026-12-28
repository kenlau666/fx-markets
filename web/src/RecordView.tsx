import { SEAL_MARGIN, SETTLE_DELAY, isQuick, toRate } from "@fx-markets/client";
import { StrKey } from "@stellar/stellar-sdk";
import { useEffect, useState } from "react";
import { CURRENCIES, KEEPER, accountUrl } from "./config";
import { Envelope } from "./Envelope";
import { explain } from "./errors";
import { change, countdown, dayTime, dollars, rate } from "./format";
import { type AccountRecord, loadRecord, wordFor } from "./market";
import { shorten } from "./Pool";
import { type Round, type Score, isSealed } from "./record";
import { Arrow } from "./Ticket";

const SHOWN = 20;
const REFRESH_MS = 60_000;

/** Anyone's results, for anyone with the link. It needs no account, and reads only the chain. */
export function RecordView({ user, me, now }: { user: string; me: string | null; now: number }) {
  const [record, setRecord] = useState<AccountRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const mine = user === me;
  const valid = StrKey.isValidEd25519PublicKey(user) || StrKey.isValidContract(user);
  const show = valid && user !== KEEPER; // the house backs both sides, thousands of times

  useEffect(() => {
    if (!show) return;
    let current = true;
    const load = () => loadRecord(user).then(
      (r) => { if (current) { setRecord(r); setError(null); } },
      (e) => { if (current) setError(explain(e)); },
    );
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => { current = false; clearInterval(timer); };
  }, [user, show]);

  if (!show) {
    return (
      <Nothing title={valid ? "This is the house" : "No such account"}>
        {valid ? "Our keeper bets the same amount on both sides of each market it opens, so its record says nothing."
          : "The address in this link isn't a Stellar account. Check that you have the whole link."}
      </Nothing>
    );
  }
  if (!record) {
    return error ? <p className="problem">{error} It tries again every minute.</p> : <p className="loading">Reading this account's bets from Stellar…</p>;
  }
  if (!record.rounds.length && !record.elsewhere) {
    return <Nothing title="No bets yet">{mine ? "Your" : "This"} account hasn't bet on anything, so there is no record to show.</Nothing>;
  }

  const { longer, quick } = record;
  const decided = longer.won + longer.lost;
  const refunded = longer.refunded + quick.refunded;
  const anyQuick = record.rounds.some((r) => isQuick(r.market));
  const anyLonger = record.rounds.some((r) => !isQuick(r.market));
  const rounds = all ? record.rounds : record.rounds.slice(0, SHOWN);
  const sealed = record.rounds.filter((r) => isSealed(r, now)).length;
  return (
    <>
      <header className="mine-head">
        <div>
          <h1>{mine ? "Your track record" : "Track record"}</h1>
          <p>Account <a href={accountUrl(user)}>{shorten(user)}</a>, with test money</p>
        </div>
        {anyLonger && (
          <dl className="prices score">
            <div><dt>Markets won</dt><dd>{decided ? `${longer.won} of ${decided}` : "None decided yet"}</dd></div>
            {decided > 0 && <div><dt>Profit</dt><dd>{change(longer.profit)} <small>on {dollars(longer.staked)} staked</small></dd></div>}
            {longer.undecided > 0 && <div><dt>Undecided</dt><dd>{longer.undecided}</dd></div>}
          </dl>
        )}
      </header>
      {error && <p className="problem">This may be out of date. {error}</p>}

      <div className="record-share">
        <p>
          {!anyLonger && `This account has bet only on ${anyQuick ? "quick markets" : "markets our keeper didn't open"} so far, and those don't count towards a record. `}
          Sealed picks open after betting closes.
          {sealed > 0 && ` ${sealed === 1 ? "One market here is" : `${sealed} markets here are`} still sealed.`}
        </p>
        <CopyLink user={user} />
      </div>
      {mine && (
        <p className="hint">
          Sharing this tells people which account is yours. They can then see when you bet and how much, but not read a pick until betting closes.
          If you have two bets on one currency, the first to open hints at the other.
        </p>
      )}
      {anyQuick && (
        <p className="record-quick">
          <strong>Quick markets: {inWords(quick)}</strong>{anyLonger && ", not counted above"}. One settles every ten minutes, and betting just before it closes is easy to win.
        </p>
      )}

      <ul className="slips">{rounds.map((r) => <Row key={r.market.id} round={r} now={now} />)}</ul>
      {record.rounds.length > rounds.length && <button className="quiet" onClick={() => setAll(true)}>Show all {record.rounds.length} markets</button>}

      <section className="rules">
        <h2>How much this tells you</h2>
        <div>
          <p><strong>It may be one of many accounts.</strong> Anyone can open several, bet differently with each, and share only the one that did well. The chain can't show that.</p>
          <p><strong>Betting late is easier.</strong> On a week of real prices, always taking the side the rate is on as betting closes was right about 8 times in 10, and about 9 in 10 without the close calls. This page doesn't show how late a bet was made.</p>
          <p>
            <strong>What counts:</strong> {record.latest ? `the latest ${record.latest} bets` : "every bet"} on the longer markets our keeper opened.
            Several bets on one market count as one result. Refunds are neither wins nor losses{refunded > 0 && ` (${refunded} so far)`}.
          </p>
          {record.elsewhere > 0 && (
            <p>
              <strong>Left out:</strong> {record.elsewhere} {record.elsewhere === 1 ? "bet on a market" : "bets on markets"} our keeper didn't open. Anyone can open one, the owner of this account included, and choose a line that is easy to win.
            </p>
          )}
        </div>
      </section>
      {!me && <p className="record-more"><a className="button primary" href="#">See today's markets</a></p>}
    </>
  );
}

/** "2 of 3, +$9.80, 1 undecided" */
function inWords(s: Score): string {
  const decided = s.won + s.lost;
  return [
    ...(decided ? [`${s.won} of ${decided} won`, change(s.profit)] : []),
    ...(s.undecided ? [`${s.undecided} undecided`] : []),
    ...(s.refunded ? [`${s.refunded} refunded`] : []),
  ].join(", ");
}

function Row({ round, now }: { round: Round; now: number }) {
  const { market: m, above, below, unopened, result } = round;
  const line = rate(toRate(m.strike));
  const sides = (["Weaker", "Stronger"] as const).filter((s) => (s === "Weaker" ? above : below) > 0n);
  const ended = m.settlePrice > 0n ? `It ended at ${rate(toRate(m.settlePrice), toRate(m.strike))}.` : "";
  const status = {
    undecided: isSealed(round, now) ? { title: "Sealed", text: `Opens in ${countdown(m.closeAt + SEAL_MARGIN - now)}` }
      : m.outcome === "Pending" ? { title: "Undecided", text: `Settles after ${dayTime(m.settleAt + SETTLE_DELAY)}` }
        : { title: "Counting", text: `${ended} Some picks are still being opened.` },
    won: { title: `Won ${dollars(round.profit)}`, text: ended },
    lost: { title: `Lost ${dollars(-round.profit)}`, text: ended },
    refunded: { title: "Stake back", text: m.settlePrice === 0n ? "No price came." : m.outcome === "Void" ? "It ended on the line." : `${ended} Nobody won.` },
  }[result];
  return (
    <li className={`slip ${result}`}>
      <Envelope state={sides.length ? "open" : "sealed"} side={sides[0]} />
      <div>
        <h2>
          <a href={`#market-${m.id}`}>
            USD/{m.currency}{" "}
            {sides.length === 1 && unopened === 0n ? <><Arrow side={sides[0]} /> {wordFor(sides[0])}</> : "above or below"} {line}
          </a>
        </h2>
        <p>{isQuick(m) && <span className="tag">Quick</span>}{dollars(round.stake)} on {dayTime(m.settleAt)}{!(m.currency in CURRENCIES) && ", not in this app"}</p>
        {sides.length > 0 && (sides.length > 1 || unopened > 0n) && (
          <p className="hint">
            {[...sides.map((s) => `${dollars(s === "Weaker" ? above : below)} ${wordFor(s)}`), ...(unopened > 0n ? [`${dollars(unopened)} not open`] : [])].join(", ")}
          </p>
        )}
        {unopened > 0n && result === "lost" && !sides.length && <p className="hint">The seal never opened.</p>}
      </div>
      <div className="slip-status"><strong>{status.title}</strong><p>{status.text}</p></div>
    </li>
  );
}

function CopyLink({ user }: { user: string }) {
  const [state, setState] = useState<"ready" | "copied" | "refused">("ready");
  const link = `${location.origin}${location.pathname}#record-${user}`;
  const copy = () => navigator.clipboard.writeText(link).then(() => setState("copied")).catch(() => setState("refused"));
  if (state === "refused") return <input className="record-link" readOnly value={link} aria-label="Link to this record" onFocus={(e) => e.target.select()} />;
  return <button className="quiet" onClick={copy}>{state === "copied" ? "Link copied" : "Copy the link"}</button>;
}

function Nothing({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="nothing">
      <Envelope state="sealed" />
      <h1>{title}</h1>
      <p>{children}</p>
      <a className="button primary" href="#">See today's markets</a>
    </section>
  );
}
