import { memo, useId } from "react";
import type { Point } from "./rates";

const [WIDTH, HEIGHT, PAD] = [240, 54, 5];
const DRAWN = 72; // points. More can't be told apart at this size

/** A day of the rate, against the line if there is one yet, small. The market's own page has the real chart. */
export const Spark = memo(function Spark({ points, strike }: { points: Point[] | null; strike: number | null }) {
  const id = useId();
  if (!points || points.length < 2) return <div className="spark" />;
  const every = Math.ceil(points.length / DRAWN);
  const few = points.filter((_, i) => (points.length - 1 - i) % every === 0);
  const rates = few.map((p) => p.rate);
  const [low, high] = [Math.min(strike ?? rates[0], ...rates), Math.max(strike ?? rates[0], ...rates)];
  const [start, end] = [few[0].at, few.at(-1)!.at];
  const x = (at: number) => ((at - start) / Math.max(1, end - start)) * WIDTH;
  const y = (r: number) => HEIGHT - PAD - ((r - low) / (high - low || 1)) * (HEIGHT - 2 * PAD);
  const line = few.map((p, i) => `${i ? "L" : "M"}${x(p.at).toFixed(1)} ${y(p.rate).toFixed(1)}`).join("");
  if (strike === null) {
    return (
      <svg className="spark" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
        <g className="chart-plain">
          <path className="chart-area" d={`${line}V${HEIGHT}H0Z`} />
          <path className="spark-line" d={line} />
        </g>
      </svg>
    );
  }
  const at = y(strike);
  return (
    <svg className="spark" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
      <clipPath id={`${id}up`}><rect width={WIDTH} height={at} /></clipPath>
      <clipPath id={`${id}down`}><rect y={at} width={WIDTH} height={HEIGHT} /></clipPath>
      {(["up", "down"] as const).map((half) => (
        <g key={half} className={`chart-${half}`} clipPath={`url(#${id}${half})`}>
          <path className="chart-area" d={`${line}V${at}H0Z`} />
          <path className="spark-line" d={line} />
        </g>
      ))}
      <line className="chart-strike" x2={WIDTH} y1={at} y2={at} />
    </svg>
  );
});
