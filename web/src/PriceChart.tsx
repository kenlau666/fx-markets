import { useEffect, useId, useRef, useState } from "react";
import { clock, rate, shortTime } from "./format";
import { pairOf } from "@fx-markets/client";
import type { Point } from "./rates";

interface Props {
  currency: string;
  /** Null while loading. */
  points: Point[] | null;
  /** The line, or null while there is none. */
  strike: number | null;
  /** Times worth marking if they fall inside the chart. */
  marks: { at: number; label: string }[];
}

const PAD = { top: 18, right: 92, bottom: 28, left: 4 };
const GAP_SECONDS = 1800; // a longer hole in the data is drawn as a hole
const TICK_HOURS = 6;
const TAG_HEIGHT = 26;

/** The last 24 hours, against the line people are betting on once there is one. */
export function PriceChart({ currency, points, strike, marks }: Props) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [{ width, height }, setSize] = useState({ width: 640, height: 300 });
  const [hovered, setHovered] = useState<number | null>(null);

  useEffect(() => {
    const observer = new ResizeObserver(([e]) => setSize({ width: e.contentRect.width, height: e.contentRect.height }));
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);

  const last = points?.at(-1);
  if (!points || !last) {
    return (
      <div className="chart" ref={box}>
        <p className="chart-empty">{points ? "The price chart isn't available right now. Betting still works." : "Loading 24 hours of prices from Reflector…"}</p>
      </div>
    );
  }

  const start = points[0].at;
  const rates = points.map((p) => p.rate);
  const [low, high] = [Math.min(strike ?? last.rate, ...rates), Math.max(strike ?? last.rate, ...rates)];
  const margin = (high - low || last.rate * 0.001) * 0.18;
  const right = width - PAD.right;
  const bottom = height - PAD.bottom;
  const x = (at: number) => PAD.left + ((at - start) / Math.max(1, last.at - start)) * (right - PAD.left);
  const y = (r: number) => bottom - ((r - low + margin) / (high - low + 2 * margin)) * (bottom - PAD.top);

  const line = points
    .map((p, i) => `${i && p.at - points[i - 1].at <= GAP_SECONDS ? "L" : "M"}${x(p.at).toFixed(1)} ${y(p.rate).toFixed(1)}`)
    .join("");
  const base = strike === null ? bottom : y(strike);
  const area = `M${x(start)} ${base}L${line.slice(1).replaceAll("M", "L")}L${x(last.at)} ${base}Z`;
  const firstTick = Math.ceil(start / (TICK_HOURS * 3600)) * TICK_HOURS * 3600;
  const ticks = [0, 1, 2, 3, 4].map((i) => firstTick + i * TICK_HOURS * 3600).filter((t) => t <= last.at);

  // Keep the two tags apart when the rate sits on the line.
  const above = strike === null || last.rate >= strike;
  const side = strike === null ? "plain" : above ? "above" : "below";
  const overlap = strike === null ? 0 : Math.max(0, TAG_HEIGHT + 2 - Math.abs(y(last.rate) - base)) / 2;
  const rateTag = y(last.rate) + (above ? -overlap : overlap);
  const lineTag = base + (above ? overlap : -overlap);

  const inside = marks.filter((m) => m.at > start && m.at <= last.at);

  const picked = hovered === null ? null : points[hovered];
  const pick = (e: React.PointerEvent) => {
    const at = start + ((e.clientX - box.current!.getBoundingClientRect().left - PAD.left) / (right - PAD.left)) * (last.at - start);
    setHovered(points.reduce((best, p, i) => (Math.abs(p.at - at) < Math.abs(points[best].at - at) ? i : best), 0));
  };

  return (
    <div className="chart" ref={box} onPointerMove={pick} onPointerDown={pick} onPointerLeave={() => setHovered(null)}>
      <svg
        width={width} height={height} role="img"
        aria-label={`${pairOf(currency)} over the last 24 hours: from ${rate(points[0].rate)} to ${rate(last.rate)}, between ${rate(Math.min(...rates))} and ${rate(Math.max(...rates))}. ${strike === null ? "" : `The line is ${rate(strike)}.`}`}
      >
        <defs>
          <clipPath id={`${id}up`}><rect x="0" y="0" width={width} height={Math.max(0, base)} /></clipPath>
          <clipPath id={`${id}down`}><rect x="0" y={base} width={width} height={height} /></clipPath>
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <line className="chart-grid" x1={x(t)} x2={x(t)} y1={PAD.top} y2={bottom} />
            <text className="chart-tick" x={x(t)} y={height - 8} textAnchor={x(t) < 24 ? "start" : "middle"}>{clock(t)}</text>
          </g>
        ))}
        {inside.map((m, i) => (
          <g key={m.label}>
            <line className="chart-mark" x1={x(m.at)} x2={x(m.at)} y1={PAD.top} y2={bottom} />
            <text className="chart-tick" x={x(m.at) - 6} y={PAD.top + 10 + (inside.length - 1 - i) * 18} textAnchor="end">{m.label}</text>
          </g>
        ))}
        {(strike === null ? ["plain"] as const : ["up", "down"] as const).map((half) => (
          <g key={half} className={`chart-${half}`} clipPath={half === "plain" ? undefined : `url(#${id}${half})`}>
            <path className="chart-area" d={area} />
            <path key={`${currency}${strike}`} className="chart-line" d={line} pathLength={1} />
          </g>
        ))}
        {strike !== null && (
          <>
            <line className="chart-strike" x1={PAD.left} x2={right} y1={base} y2={base} />
            <g className="chart-tag strike" transform={`translate(${right + 10} ${lineTag})`}>
              <path d={`M-9 0L0 ${-TAG_HEIGHT / 2}H78V${TAG_HEIGHT / 2}H0Z`} />
              <text x="36" y="5" textAnchor="middle">{rate(strike)}</text>
            </g>
          </>
        )}
        <g className={`chart-tag ${side}`} transform={`translate(${right + 10} ${rateTag})`}>
          <path d={`M-9 0L0 ${-TAG_HEIGHT / 2}H78V${TAG_HEIGHT / 2}H0Z`} />
          <text x="36" y="5" textAnchor="middle">{rate(last.rate)}</text>
        </g>
        <g className={`chart-dot ${side}`} transform={`translate(${x(last.at)} ${y(last.rate)})`}>
          <circle className="pulse" r="5" />
          <circle r="5" />
        </g>

        {picked && (
          <g className="chart-cursor">
            <line x1={x(picked.at)} x2={x(picked.at)} y1={PAD.top} y2={bottom} />
            <circle cx={x(picked.at)} cy={y(picked.rate)} r="4.5" />
          </g>
        )}
      </svg>
      {picked && (
        <p className="chart-readout" style={{ left: Math.min(Math.max(x(picked.at), 70), right - 40) }}>
          <strong>{rate(picked.rate)}</strong> {shortTime(picked.at)}
        </p>
      )}
    </div>
  );
}
