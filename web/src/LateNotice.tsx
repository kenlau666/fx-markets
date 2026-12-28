import { ago } from "./format";
import type { World } from "./market";

const STALE_SECONDS = 30 * 60;

/** Shown while prices are late reaching testnet, because then nothing can settle. */
export function LateNotice({ world, now }: { world: World; now: number }) {
  if (now - world.copiedAt <= STALE_SECONDS) return null;
  return (
    <p className="late">
      Settling is running late: prices last reached testnet {ago(now - world.copiedAt)}. If a market's price still isn't
      there six hours after its settlement time, everyone gets their stake back.
    </p>
  );
}
