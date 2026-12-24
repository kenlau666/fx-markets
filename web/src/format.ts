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

export function money(value: number, currency: string): string {
  return value.toLocaleString("en-US", {
    style: "currency", currency, currencyDisplay: "narrowSymbol", maximumFractionDigits: 0,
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
