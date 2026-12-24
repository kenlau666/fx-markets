// A market's bets, with picks opened in this browser as soon as they can be.
import { type Bet, type Market, SEAL_MARGIN, type Side, openSeal } from "@fx-markets/client";
import { useEffect, useState } from "react";
import { loadBetsIn } from "./market";

export interface ShownBet extends Bet {
  /** The pick, from the chain or decrypted here. Undefined while sealed. */
  side?: Side;
}

const RETRY_MS = 3000;
const MAX_TRIES = 6;

/**
 * Once betting has closed, drand's key is public and every seal can be decrypted by anyone.
 * So the app doesn't wait for the picks to be recorded on-chain: it opens them itself.
 * Before then there is no key, and nothing here tries.
 */
export function useBets(market: Market, now: number): ShownBet[] {
  const [bets, setBets] = useState<Bet[]>([]);
  const [opened, setOpened] = useState<Record<string, Side>>({});
  const canOpen = now >= market.closeAt + SEAL_MARGIN;

  // A new bet, a newly opened pick or the result changes what the chain holds.
  useEffect(() => {
    let current = true;
    loadBetsIn(market).then((b) => current && setBets(b), () => {}); // the market's totals still show
    return () => { current = false; };
  }, [market.id, market.bets, market.opened, market.outcome]);

  useEffect(() => {
    if (!canOpen) return;
    let current = true;
    const open = async (bet: Bet) => {
      for (let tries = 1; current && tries <= MAX_TRIES; tries++) {
        try {
          const { side } = await openSeal(bet.sealed);
          if (current) setOpened((o) => ({ ...o, [keyOf(bet)]: side }));
          return;
        } catch {
          // drand can be a few seconds late. A seal that holds no pick never opens.
          await new Promise((r) => setTimeout(r, RETRY_MS));
        }
      }
    };
    bets.filter((b) => !b.pick).forEach(open);
    return () => { current = false; };
  }, [bets, canOpen]);

  return bets.filter((b) => b.marketId === market.id).map((b) => ({ ...b, side: b.pick ?? opened[keyOf(b)] }));
}

const keyOf = (b: Bet) => `${b.marketId}.${b.id}`;
