import { COVER_ERRORS } from "@fx-markets/client";

const NOT_ENOUGH = "This account doesn't have enough test dollars for that.";
const TOKEN_BALANCE_TOO_LOW = 10;

/** The RPC client throws plain objects for some failures, so String(e) isn't enough. */
export function errorText(e: unknown): string {
  if (typeof e === "object" && e !== null && "message" in e) return String(e.message);
  return String(e);
}

/** Turn a failed call into a sentence that says what to do. Errors start with the method's name. */
export function explain(e: unknown): string {
  const text = errorText(e);
  const code = Number(/Error\(Contract, #(\d+)\)/.exec(text)?.[1]);
  if (text.startsWith("drip") && code === 2) {
    return "This account already collected test dollars. It can collect again 24 hours after the last time.";
  }
  // Paying in calls the token contract, whose code 10 differs from the cover contract's.
  if (/^(buy|offer)/.test(text) && code === TOKEN_BALANCE_TOO_LOW) return NOT_ENOUGH;
  const known = (COVER_ERRORS as Record<number, string>)[code];
  if (known) return known;
  if (/failed to fetch|network|timeout|\b50\d\b|\b429\b|queue full/i.test(text)) {
    return "Stellar's testnet didn't answer. Check your connection and try again.";
  }
  return `That didn't go through: ${text.split("\n")[0]}`;
}
