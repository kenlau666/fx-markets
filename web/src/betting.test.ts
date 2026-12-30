// The last button before money moves: what it says is what is sent.
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { type Bet, type Market, type Side, UNIT, toOraclePrice } from "@fx-markets/client";
import { createElement } from "react";
import type { ViewProps } from "./App";
import { close, load, show, standIns } from "./testing/page.ts";
import type { Wallet } from "./wallet.ts";

const { Ticket } = await load<typeof import("./Ticket")>("Ticket.tsx");
const { MyBets } = await load<typeof import("./MyBets")>("MyBets.tsx");
const { rememberPick, sawWin, unseenWin } = await load<typeof import("./picks")>("picks.ts");
const { contractOf } = await load<typeof import("./config")>("config.ts");
after(close);

const ME = "GAY4NXP5K2KCK6J55IL63ARL5UREAQUD7N3L2WZFIMSAL7DMI5YY2GX3";
const now = Math.floor(Date.now() / 1000);
const market = (id: number, currency: string, line: number): Market => ({
  id, currency, strike: toOraclePrice(line, currency), closeAt: now + 3600, settleAt: now + 7200, records: 6, minRecords: 6,
  outcome: "Pending", pool: 50n * UNIT, bets: 2, opened: 0, stronger: 0n, weaker: 0n, settlePrice: 0n, recordsUsed: 0, settledAt: 0,
});
/** One that starts five minutes after betting closes, from a price nobody has yet. */
const upDown: Market = { ...market(9, "MXN", 1), strike: 0n, lineAt: now + 3900, settleAt: now + 4500, records: 1, minRecords: 1 };
const real = market(7, "BRL", 5.65), bitcoin = market(8, "BTC", 48_600);
const account: Wallet = { asks: false, publicKey: () => ME, signTransaction: async (xdr) => xdr };
const props: ViewProps = {
  world: { spots: {}, copiedAt: now, loadedAt: now, mine: [], ready: new Set(), markets: new Map([[7, real], [8, bitcoin], [9, upDown]]), house: new Set([7, 8, 9]) },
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
  [upDown, "Up", "Weaker", 10n], [upDown, "Down", "Stronger", 25n],
] as [Market, string, Side, bigint][]) {
  test(`${word} on ${m.currency} for $${stake} seals that side and stakes that much`, async () => {
    const page = await show(createElement(Ticket, { ...props, market: m }));
    await page.press(page.button(new RegExp(`^ ?${word} ?[\\d,.]*$`)));
    await page.press(page.button(new RegExp(`^\\$${stake}$`)));
    const seal = page.button(/^Seal my pick/);
    assert.equal(seal.textContent, `Seal my pick and bet $${stake}`);
    await page.press(seal);
    assert.deepEqual(sent, [{ contract: contractOf(m.id), user: ME, market: m.id, side, stake: stake * UNIT }]);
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

const closed = (more: Partial<Market>): Market => ({ ...upDown, closeAt: now - 400, lineAt: now - 100, settleAt: now + 500, bets: 2, opened: 2, ...more });

test("a market without a line yet says when it starts, and never shows a line", async () => {
  const page = await show(createElement(Ticket, { ...props, market: upDown }));
  assert.match(page.text(), /USD\/MXN up or down\?/);
  assert.match(page.text(), /The round starts from Reflector's price at \d\d:\d\d UTC, an average of the five minutes before/);
  assert.match(page.text(), /It then runs for 10 minutes\./);
  assert.doesNotMatch(page.text(), /above|below|Infinity|NaN|∞/i);
  await page.leave();
});

test("anyone can record the starting price once it is on testnet", async () => {
  const calls: unknown[][] = [];
  standIns.setLine = async (contract, signer, id) => { calls.push([contract, signer.publicKey(), id]); return { hash: "ab" }; };
  const at = (copiedAt: number) => show(createElement(Ticket, { ...props, world: { ...props.world, copiedAt }, market: closed({}) }));
  let page = await at(now - 400);
  assert.match(page.text(), /Waiting for the starting price to reach testnet/);
  assert.throws(() => page.button(/^Record it now/));
  await page.leave();
  page = await at(now - 100);
  await page.press(page.button(/^Record it now/));
  assert.deepEqual(calls, [[contractOf(9), ME, 9]]);
  await page.leave();
});

test("how a round ended, and refunds when a price never came", async () => {
  const text = async (more: Partial<Market>) => {
    const page = await show(createElement(Ticket, { ...props, market: closed({ lineAt: now - 900, settleAt: now - 300, settledAt: now - 250, ...more }) }));
    const t = page.text();
    await page.leave();
    assert.doesNotMatch(t, /Infinity|NaN|∞/);
    return t;
  };
  assert.match(await text({ strike: toOraclePrice(18.2, "MXN"), outcome: "Weaker", settlePrice: toOraclePrice(18.25, "MXN"), recordsUsed: 1 }), /It went up, from 18\.2.* to 18\.25.*Started at 18\.2/);
  assert.match(await text({ outcome: "Void" }), /No price came, so stakes go back.*The starting price never came/);
  assert.match(await text({ strike: toOraclePrice(18.2, "MXN"), outcome: "Void", settlePrice: toOraclePrice(18.2, "MXN") }), /It ended where it started, at 18\.2.*so stakes go back/);
});

test("winning on one side of a market and losing more on the other isn't a win", async () => {
  const bet = (id: number, stake: bigint, pick: Side): Bet => ({ marketId: 9, id, user: ME, stake: stake * UNIT, commitment: `c${id}`, sealed: new Uint8Array(), pick, paid: pick === "Weaker" });
  const m = closed({ strike: toOraclePrice(18.2, "MXN"), outcome: "Weaker", settlePrice: toOraclePrice(18.25, "MXN"), settledAt: now, pool: 60n * UNIT, weaker: 20n * UNIT, stronger: 40n * UNIT });
  for (const id of [0, 1]) rememberPick(`c${id}`, "Weaker");
  const world = (mine: Bet[]) => ({ ...props.world, mine, markets: new Map([[9, m]]) });
  // $5 up won $9.80. $15 down lost: −$5.20 in all.
  const lost = world([bet(0, 5n, "Weaker"), bet(1, 15n, "Stronger")]);
  assert.equal(unseenWin(lost), undefined);
  const page = await show(createElement(MyBets, { ...props, world: lost }));
  assert.match(page.text(), /Profit so far−\$5\.20/);
  assert.match(page.text(), /You bet on both sides here: −\$5\.20 in all\./);
  assert.doesNotMatch(page.text(), /Share this win/);
  await page.leave();
  // The other way round, there is something to celebrate: what is left after the loss.
  const won = world([bet(0, 15n, "Weaker"), bet(1, 5n, "Stronger")]);
  assert.equal(unseenWin(won)?.net, 244n * UNIT / 10n);
  sawWin(unseenWin(won)!);
  assert.equal(unseenWin(won), undefined);
});
