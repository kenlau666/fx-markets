// The last button before money moves: what it says is what is sent.
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { type Market, type Side, UNIT, toOraclePrice } from "@fx-markets/client";
import { createElement } from "react";
import type { ViewProps } from "./App";
import { close, load, show, standIns } from "./testing/page.ts";
import type { Wallet } from "./wallet.ts";

const { Ticket } = await load<typeof import("./Ticket")>("Ticket.tsx");
const { MARKETS } = await load<typeof import("./config")>("config.ts");
after(close);

const ME = "GAY4NXP5K2KCK6J55IL63ARL5UREAQUD7N3L2WZFIMSAL7DMI5YY2GX3";
const now = Math.floor(Date.now() / 1000);
const market = (id: number, currency: string, line: number): Market => ({
  id, currency, strike: toOraclePrice(line, currency), closeAt: now + 3600, settleAt: now + 7200, records: 6, minRecords: 6,
  outcome: "Pending", pool: 50n * UNIT, bets: 2, opened: 0, stronger: 0n, weaker: 0n, settlePrice: 0n, recordsUsed: 0, settledAt: 0,
});
const real = market(7, "BRL", 5.65), bitcoin = market(8, "BTC", 48_600);
const account: Wallet = { asks: false, publicKey: () => ME, signTransaction: async (xdr) => xdr };
const props: ViewProps = {
  world: { spots: {}, copiedAt: now, loadedAt: now, mine: [], ready: new Set(), markets: new Map([[7, real], [8, bitcoin]]), house: new Set([7, 8]) },
  account, balance: 1000n * UNIT, busy: false, now, history: {}, activity: [],
  act: async (_progress, _done, action) => { await action(); }, connect: () => {}, tryIt: () => {}, refresh: async () => {},
};

let sent: { contract: string; user: string; market: number; side: Side; stake: bigint }[] = [];
beforeEach(() => {
  sent = [];
  standIns.placeBet = async (contract, signer, m, side, stake) => {
    sent.push({ contract, user: signer.publicKey(), market: m.id, side, stake });
    return { hash: "ab" };
  };
});

// A currency is quoted per dollar, so above the line it is weaker. A coin is quoted in dollars.
for (const [m, word, side, stake] of [
  [real, "Above", "Weaker", 10n], [real, "Below", "Stronger", 25n],
  [bitcoin, "Above", "Stronger", 50n], [bitcoin, "Below", "Weaker", 5n],
] as [Market, string, Side, bigint][]) {
  test(`${word} on ${m.currency} for $${stake} seals that side and stakes that much`, async () => {
    const page = await show(createElement(Ticket, { ...props, market: m }));
    await page.press(page.button(new RegExp(`^ ?${word} ?[\\d,.]+$`)));
    await page.press(page.button(new RegExp(`^\\$${stake}$`)));
    const seal = page.button(/^Seal my pick/);
    assert.equal(seal.textContent, `Seal my pick and bet $${stake}`);
    await page.press(seal);
    assert.deepEqual(sent, [{ contract: MARKETS, user: ME, market: m.id, side, stake: stake * UNIT }]);
    assert.match(page.text(), /Your pick is sealed/);
    await page.leave();
  });
}

test("nothing is sent before a side is picked, or for more than the account holds", async () => {
  const page = await show(createElement(Ticket, { ...props, balance: 20n * UNIT, market: real }));
  await page.press(page.button(/^Pick a side/));
  await page.press(page.button(/^ ?Above/));
  await page.press(page.button(/^\$25$/));
  await page.press(page.button(/^More than you have/));
  assert.deepEqual(sent, []);
  await page.leave();
});
