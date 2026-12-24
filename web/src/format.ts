/** Token units (7 decimals) as "1,234.50". */
export function tusd(units: bigint): string {
  return (Number(units) / 1e7).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** An FX rate with the digits people quote: 5.652, 58.73, 1,398.5. */
export function rate(value: number): string {
  const decimals = Math.min(4, Math.max(1, 4 - Math.floor(Math.log10(value))));
  return value.toLocaleString("en-US", {
    minimumFractionDigits: value < 100 ? 2 : 0, maximumFractionDigits: decimals,
  });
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

/** Time left as "2d 4h", "3h 12m" or "4m 09s". */
export function countdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const [d, h, m] = [Math.floor(s / 86_400), Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60];
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m ${String(s % 60).padStart(2, "0")}s`;
}
