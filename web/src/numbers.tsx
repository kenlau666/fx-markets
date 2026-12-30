import { type Market, SEAL_MARGIN, dueAt } from "@fx-markets/client";
import { SYMBOLS } from "./config";

export function Coin({ currency }: { currency: string }) {
  return <span className="coin" aria-hidden="true">{SYMBOLS[currency]}</span>;
}

export function Countdown({ market: m, now }: { market: Market; now: number }) {
  const next = [
    { at: m.closeAt, label: "Betting closes in" },
    { at: m.closeAt + SEAL_MARGIN, label: "Seals open in" },
    ...(m.lineAt ? [{ at: m.lineAt, label: "Starts in" }, { at: m.settleAt, label: "Ends in" }] : []),
    { at: dueAt(m), label: "Settles in" },
  ].find((s) => now < s.at);
  const left = (next?.at ?? 0) - now;
  if (m.outcome !== "Pending" || !next) return null;
  const units = [
    { value: Math.floor(left / 86_400), name: "days" },
    { value: Math.floor(left / 3600) % 24, name: "hrs" },
    { value: Math.floor(left / 60) % 60, name: "min" },
    { value: left % 60, name: "sec" },
  ];
  const parts = units[0].value ? units.slice(0, 3) : units[1].value ? units.slice(1) : units.slice(2);
  return (
    <div className={`countdown ${now < m.closeAt + SEAL_MARGIN && left <= 60 ? "last" : ""}`} role="timer">
      <p>{next.label}</p>
      <div>
        {parts.map((p) => (
          <span key={p.name}><b>{String(p.value).padStart(2, "0")}</b> {p.name}</span>
        ))}
      </div>
    </div>
  );
}

/** A number whose digits roll into place when it changes. */
export function Rolling({ text }: { text: string }) {
  return (
    <span className="rolling" aria-label={text}>
      {[...text].map((c, i) => (
        <span key={i} aria-hidden="true">
          {/\d/.test(c)
            ? <span className="digit"><span style={{ translate: `0 -${Number(c) * 10}%` }}>{"0123456789".split("").map((d) => <i key={d}>{d}</i>)}</span></span>
            : c}
        </span>
      ))}
    </span>
  );
}
