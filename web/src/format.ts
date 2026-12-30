import { rateDecimals } from "@fx-markets/client";

/** Token units (7 decimals) as "1,234.50". */
export function tusd(units: bigint): string {
  return (Number(units) / 1e7).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** An FX rate with the digits people quote: 5.652, 58.73, 1,398.5. With more if it would look equal to `line`. */
export function rate(value: number, line = value): string {
  return value.toLocaleString("en-US", {
    minimumFractionDigits: value < 100 ? 2 : 0, maximumFractionDigits: decimalsBeside(value, line),
  });
}

/** Enough decimals to tell a rate from the line, however close it came. */
function decimalsBeside(value: number, line: number): number {
  let n = rateDecimals(line);
  while (value !== line && n < 8 && value.toFixed(n) === line.toFixed(n)) n++;
  return n;
}

/** How far a rate is from the line. */
export function gap(value: number, line: number): string {
  return Math.abs(value - line).toLocaleString("en-US", { maximumFractionDigits: decimalsBeside(value, line) });
}

/** "Fri 1 Jan", in UTC because settlement times are. */
export function day(ts: number): string {
  return new Date(ts * 1000).toLocaleDateString("en-GB", {
    weekday: "short", day: "numeric", month: "short", timeZone: "UTC",
  });
}

export function dayTime(ts: number): string {
  const time = new Date(ts * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
  return `${day(ts)}, ${time} UTC`;
}

/** "24 Dec, 12:00", in UTC. */
export function shortTime(ts: number): string {
  return new Date(ts * 1000).toLocaleString("en-GB", {
    day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC",
  });
}

/** "12:00", in UTC. */
export function clock(ts: number): string {
  return new Date(ts * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
}

/** "12:00 UTC", or the day if that is a while off. */
export const clockOrDay = (ts: number, now: number) => (ts - now < 72_000 ? `${clock(ts)} UTC` : day(ts));

/** "just now", "4 min ago", "3 h ago". */
export function ago(seconds: number): string {
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)} h ago`;
  return `${Math.floor(seconds / 86_400)} d ago`;
}

/** Token units as dollars, without the cents when there are none: $25, $14.90. */
export function dollars(units: bigint): string {
  return `$${tusd(units).replace(/\.00$/, "")}`;
}

/** A gain or a loss: +$14.90, −$5, $0. */
export function change(units: bigint): string {
  return units < 0n ? `−${dollars(-units)}` : units > 0n ? `+${dollars(units)}` : dollars(0n);
}

/** Time left as "2d 4h", "3h 12m", "4m 09s" or "9s". */
export function countdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const [d, h, m] = [Math.floor(s / 86_400), Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60];
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  if (!m) return `${s}s`;
  return `${m}m ${String(s % 60).padStart(2, "0")}s`;
}
