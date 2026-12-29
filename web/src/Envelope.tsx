import type { Place } from "@fx-markets/client";
import { useId } from "react";

interface Props {
  /**
   * sealed: shut, pick hidden. sealing: plays the pick going in and the stamp landing.
   * open: seal broken, pick out; `delay` staggers the breaking.
   */
  state: "sealed" | "sealing" | "open";
  /** Where the pick inside says the price ends. */
  place?: Place;
  /** The wax takes its shape from these bytes: for a real bet, its ciphertext on the chain. */
  seed?: Uint8Array;
  delay?: number;
}

const UP = "0,-10 11,8 -11,8";
const DOWN = "0,10 11,-8 -11,-8";

/** A pick in an envelope, shut with wax until betting closes. */
export function Envelope({ state, place, seed, delay = 0 }: Props) {
  const id = useId();
  const wax = waxPath(seed ?? DEFAULT_SEED, 21);
  return (
    <svg className={`envelope ${state}`} viewBox="0 0 160 140" aria-hidden="true" style={{ "--delay": `${delay}ms` } as React.CSSProperties}>
      <defs>
        <clipPath id={`${id}a`}><path d="M-32-32H4L-5-16L6-4L-4 9L5 32H-32Z" /></clipPath>
        <clipPath id={`${id}b`}><path d="M32-32H4L-5-16L6-4L-4 9L5 32H32Z" /></clipPath>
      </defs>
      <rect className="env-inside" x="1" y="48" width="158" height="88" rx="3" />
      <rect x="1" y="48" width="158" height="88" rx="3" fill="url(#tint)" />
      <g className="env-flap-up">
        <path className="env-inside" d="M1 48L80 2L159 48Z" />
        <path d="M1 48L80 2L159 48Z" fill="url(#tint)" />
      </g>
      {place && (
        <g className={`env-slip ${place}`}>
          <rect x="22" y="54" width="116" height="70" rx="3" />
          <polygon points={place === "above" ? UP : DOWN} transform="translate(80 78) scale(1.5)" />
        </g>
      )}
      <path className="env-front" d="M1 48L80 102L159 48V133a3 3 0 0 1-3 3H4a3 3 0 0 1-3-3Z" />
      <path className="env-fold" d="M2 135L66 92M158 135L94 92" />
      <path className="env-flap" d="M1 48H159L84 101Q80 104 76 101Z" />
      <g transform="translate(80 94)">
        <g className="wax">
          {(["a", "b"] as const).map((half) => (
            <g key={half} className={`wax-${half}`}>
              <g clipPath={`url(#${id}${half})`}>
                <path className="wax-body" d={wax} />
                <circle className="wax-ring" r="14.5" />
                <polygon className="wax-mark" points="0,-10 7,-1.6 -7,-1.6" />
                <polygon className="wax-mark" points="0,10 7,1.6 -7,1.6" />
              </g>
            </g>
          ))}
        </g>
      </g>
    </svg>
  );
}

/** The pattern printed inside bank envelopes so nobody can read through them. Used by url(#tint). */
export function SecurityTint() {
  return (
    <svg className="sr" aria-hidden="true">
      <defs>
        <pattern id="tint" width="10" height="9" patternUnits="userSpaceOnUse">
          <path d="M2.5 .7L4.7 4H.3ZM7.5 8.3L9.7 5H5.3Z" className="tint-ink" />
          <path d="M7.5 .7V4M2.5 5V8.3" className="tint-line" />
        </pattern>
      </defs>
    </svg>
  );
}

/** The mark: above and below, pressed into one seal. */
export function Logo() {
  return (
    <svg className="logo" viewBox="-26 -26 52 52" aria-hidden="true">
      <path className="wax-body" d={waxPath(DEFAULT_SEED, 22)} />
      <polygon className="wax-mark" points="0,-13 9,-2 -9,-2" />
      <polygon className="wax-mark" points="0,13 9,2 -9,2" />
    </svg>
  );
}

const DEFAULT_SEED = new Uint8Array([90, 12, 201, 77, 150, 33, 240, 101, 8, 188, 64, 129, 222, 47, 173, 20]);
const LOBES = 16;

/** A blob of wax: a circle whose edge is pushed in and out by the seed. */
function waxPath(seed: Uint8Array, radius: number): string {
  const tail = seed.slice(-LOBES * 4);
  const points = Array.from({ length: LOBES }, (_, i) => {
    const r = radius * (0.9 + (((tail[i] ?? 0) * 37) % 64) / 64 * 0.24);
    const angle = (i / LOBES) * 2 * Math.PI;
    return [r * Math.cos(angle), r * Math.sin(angle)];
  });
  const middle = (i: number) => {
    const [a, b] = [points[i % LOBES], points[(i + 1) % LOBES]];
    return `${((a[0] + b[0]) / 2).toFixed(2)} ${((a[1] + b[1]) / 2).toFixed(2)}`;
  };
  const curves = points.map((_, i) => {
    const p = points[(i + 1) % LOBES];
    return `Q${p[0].toFixed(2)} ${p[1].toFixed(2)} ${middle(i + 1)}`;
  });
  return `M${middle(0)}${curves.join("")}Z`;
}
