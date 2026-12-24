import { useState } from "react";
import { type Situation, landed } from "./cover-math";
import { money, rate } from "./format";

interface Props {
  situation: Situation;
  contracts: number;
  currency: string;
}

const W = 640;
const H = 340;
const PAD = { left: 8, right: 8, top: 34, bottom: 34 };

/** What lands at each possible rate, with and without cover. Drag to try a rate. */
export function PayoffChart({ situation, contracts, currency }: Props) {
  const { spot, strike } = situation;
  // Keep both the strike and today's rate in view, whichever is higher.
  const gap = Math.max(Math.abs(spot - strike), spot * 0.002);
  const min = Math.min(spot, strike) - 2.4 * gap;
  const max = Math.max(spot, strike) + 1.6 * gap;
  const [picked, setPicked] = useState<number | null>(null); // 0..1 across the chart
  const t = picked ?? (Math.min(spot, strike) - gap - min) / (max - min);
  const at = min + t * (max - min);

  const withCover = (r: number) => landed(situation, r, contracts);
  const without = (r: number) => landed(situation, r, 0);
  const justBelow = strike - gap * 1e-6;

  const ys = [min, justBelow, strike, max].flatMap((r) => [withCover(r), without(r)]);
  const lo = Math.min(...ys);
  const hi = Math.max(...ys);
  const x = (r: number) => PAD.left + ((r - min) / (max - min)) * (W - PAD.left - PAD.right);
  const y = (v: number) => H - PAD.bottom - ((v - lo) / (hi - lo || 1)) * (H - PAD.top - PAD.bottom);
  const line = (f: (r: number) => number, a: number, b: number) => `M${x(a)} ${y(f(a))}L${x(b)} ${y(f(b))}`;

  const mine = withCover(at);
  const bare = without(at);
  const difference = mine - bare;

  return (
    <figure className="payoff">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`What you get in ${currency} at each rate, with and without cover`}>
        <defs>
          <pattern id="engraved" width="7" height="7" patternUnits="userSpaceOnUse">
            <path d="M0 3.5Q1.75 0.5 3.5 3.5T7 3.5" className="engraving" />
          </pattern>
        </defs>
        <rect x={0} y={0} width={x(strike)} height={H - PAD.bottom} fill="url(#engraved)" />
        <text x={x(strike) - 10} y={20} textAnchor="end" className="zone">cover pays</text>
        <text x={x(strike) + 10} y={20} className="quiet">cover pays nothing</text>

        <path d={line(without, min, max)} className="without" />
        <path d={line(withCover, min, justBelow)} className="with" />
        <path d={line(withCover, strike, max)} className="with" />

        <line x1={x(strike)} x2={x(strike)} y1={8} y2={H - PAD.bottom} className="strike" />
        <line x1={0} x2={W} y1={H - PAD.bottom} y2={H - PAD.bottom} className="axis" />
        <text x={x(strike)} y={H - 10} textAnchor="middle" className="tick">{rate(strike)}</text>
        <text x={x(spot)} y={H - 10} textAnchor="middle" className="tick">{rate(spot)} today</text>

        <line x1={x(at)} x2={x(at)} y1={y(Math.max(mine, bare))} y2={y(Math.min(mine, bare))} className="difference" />
        <circle cx={x(at)} cy={y(bare)} r={6} className="dot-without" />
        <circle cx={x(at)} cy={y(mine)} r={7.5} className="dot-with" />
      </svg>
      <input
        type="range" min={0} max={1000} value={Math.round(t * 1000)}
        onChange={(e) => setPicked(Number(e.target.value) / 1000)}
        aria-label="Try a rate on the day" aria-valuetext={rate(at)}
      />
      <figcaption>
        <p>If a dollar is worth <strong>{rate(at)}</strong> that day, you end up with</p>
        <p className="outcomes">
          <span className="key-with"><strong>{money(mine, currency)}</strong> with cover</span>
          <span className="key-without"><strong>{money(bare, currency)}</strong> without</span>
        </p>
        <p className="hint">
          {Math.abs(difference) < 0.5
            ? "The same either way."
            : difference > 0
              ? `Cover leaves you ${money(difference, currency)} better off, after what you paid for it.`
              : `Cover costs you ${money(-difference, currency)} here, the price of being protected.`}
        </p>
      </figcaption>
    </figure>
  );
}
