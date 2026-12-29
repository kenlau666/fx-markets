import { MARKET_ERRORS, TxError } from "@fx-markets/client";
import { WalletError } from "./wallet";

const NOT_ENOUGH = "This account doesn't have enough test dollars for that.";
const TOKEN_BALANCE_TOO_LOW = 10;

/** The RPC client throws plain objects for some failures, so String(e) isn't enough. */
export function errorText(e: unknown): string {
  if (typeof e === "object" && e !== null && "message" in e) return String(e.message);
  return String(e);
}

/** Turn a failed call into a sentence that says what to do. Errors start with the method's name. */
export function explain(e: unknown): string {
  if (e instanceof WalletError) return e.message;
  const text = errorText(e);
  const code = Number(/Error\(Contract, #(\d+)\)/.exec(text)?.[1]);
  if (text.startsWith("drip") && code === 2) {
    return "This account already collected test dollars. It can collect again 24 hours after the last time.";
  }
  if (text.startsWith("bet") && code === TOKEN_BALANCE_TOO_LOW) return NOT_ENOUGH;
  const known = MARKET_ERRORS[code];
  if (known) return known;
  if (e instanceof TxError) {
    if (text.includes("txTooLate")) return "Stellar says this arrived too late. Check that your device's clock is right, then try again.";
    if (text.includes("txBadAuth")) return "Stellar didn't accept the signature. Check that Varial is on Testnet and on the account you connected.";
    return e.outcome === "unknown"
      ? "Stellar hasn't answered, so this may or may not have gone through."
      : "The network was too busy to take it. Nothing was taken from your account, so you can try again.";
  }
  if (/too early to decrypt/i.test(text)) return "This pick is still sealed. Try again in a minute.";
  if (/failed to fetch|network|timeout|aborted|load failed|\b50\d\b|\b429\b|queue full/i.test(text)) {
    return "The network didn't answer. Check your connection and try again.";
  }
  return `That didn't go through: ${text.split("\n")[0]}`;
}
