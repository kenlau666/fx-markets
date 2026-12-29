import assert from "node:assert/strict";
import { after, test } from "node:test";
import { type Market, type Place, UNIT, toOraclePrice } from "@fx-markets/client";
import { createElement } from "react";
import type { ViewProps } from "./App";
import { close, device, load, show } from "./testing/page.ts";
import type { World } from "./world.ts";

const { Board } = await load<typeof import("./Board")>("Board.tsx");
const { carriedPlace, dropCarried } = await load<typeof import("./carry")>("carry.ts");
const { Ticket } = await load<typeof import("./Ticket")>("Ticket.tsx");
after(close);

const now = Math.floor(Date.now() / 1000);
const market = (id: number, more: Partial<Market> = {}): Market => ({
  id, currency: "BRL", strike: toOraclePrice(5.65, "BRL"), closeAt: now + 3600, settleAt: now + 7200, records: 6, minRecords: 6,
  outcome: "Pending", pool: 50n * UNIT, bets: 2, opened: 0, stronger: 0n, weaker: 0n, settlePrice: 0n, recordsUsed: 0, settledAt: 0, ...more,
});
const longer = market(7), quick = market(9, { closeAt: now + 300, settleAt: now + 420, records: 1, minRecords: 1 });
const world: World = {
  spots: { BRL: { rate: 5.66, at: now } }, copiedAt: now, loadedAt: now, mine: [], ready: new Set(),
  markets: new Map([longer, quick].map((m) => [m.id, m])), house: new Set([7, 9]),
};
const props: ViewProps & { world: World } = {
  world, account: null, balance: undefined, busy: false, now, history: {}, activity: [],
  act: async () => {}, connect: () => {}, tryIt: () => {}, refresh: async () => {},
};
const board = () => show(createElement(Board, { ...props, route: "" }));

for (const [name, m] of [["a card", longer], ["the quick round", quick]] as const) {
  for (const [word, place] of [["Above", "above"], ["Below", "below"]] as [string, Place][]) {
    test(`${word} on ${name} opens that market with ${word.toLowerCase()} picked, and keeps it out of the address`, async () => {
      const page = await board();
      await page.press(page.button(m === quick ? new RegExp(`^ ?${word} ?5`) : new RegExp(`^${word} .*USD/BRL`)));
      assert.equal(location.hash, `#market-${m.id}`);
      assert.equal(carriedPlace(m.id), place);
      await page.leave();

      const ticket = await show(createElement(Ticket, { ...props, market: m }));
      const pressed = (w: string) => ticket.button(new RegExp(`^ ?${w} ?5`)).getAttribute("aria-pressed");
      assert.equal(pressed(word), "true");
      assert.equal(pressed(word === "Above" ? "Below" : "Above"), "false");
      assert.match(ticket.text(), /Connect Varial to bet \$10/);
      await ticket.leave();
      dropCarried();
    });
  }
}

test("a coin is quoted in dollars, and its higher price is above the line", async () => {
  const coin = market(8, { currency: "BTC", strike: toOraclePrice(48_600, "BTC"), outcome: "Stronger", opened: 2, settlePrice: toOraclePrice(48_650, "BTC"), closeAt: now - 7200, settleAt: now - 3600 });
  const ticket = await show(createElement(Ticket, { ...props, market: coin }));
  assert.match(ticket.text(), /BTC\/USD above or below 48,600\?/);
  assert.match(ticket.text(), /It ended above, at 48,650/);
  await ticket.leave();
});

test("while currency markets are shut, the quick round is on a coin, and the board says why", async () => {
  const coin = market(10, { currency: "ETH", strike: toOraclePrice(1560.2, "ETH"), closeAt: now + 300, settleAt: now + 420, records: 1, minRecords: 1 });
  const shut = { ...world, markets: new Map([longer, coin].map((m) => [m.id, m])), house: new Set([7, 10]) };
  const page = await show(createElement(Board, { ...props, world: shut, route: "" }));
  assert.match(page.text(), /ETH\/USD above or below 1,560\.2\?/);
  assert.match(page.text(), /It settles while currency markets are shut, so it's on Ether\./);
  await page.leave();
  const usual = await board();
  assert.doesNotMatch(usual.text(), /ETH|markets are shut/); // on a weekday nothing mentions coins
  await usual.leave();
});

test("a test account can bet instead of a wallet: second on a computer, first on a phone", async () => {
  const asked: string[] = [];
  const ticket = () => show(createElement(Ticket, { ...props, market: longer, connect: () => asked.push("wallet"), tryIt: () => asked.push("test") }));
  let page = await ticket();
  await page.press(page.button(/^ ?Above/));
  await page.press(page.button(/^Connect Varial to bet/));
  await page.press(page.button(/^Try it without a wallet/));
  assert.deepEqual(asked, ["wallet", "test"]);
  await page.leave();

  device.phone = true;
  page = await ticket();
  await page.press(page.button(/^ ?Above/));
  assert.doesNotMatch(page.text(), /Connect Varial/);
  await page.press(page.button(/^Get a test account to bet/));
  assert.deepEqual(asked, ["wallet", "test", "test"]);
  await page.leave();
  device.phone = false;
});

test("leaving an account with a bet still listed doesn't take the market down", async () => {
  const bet = { marketId: 7, id: 0, user: "G", stake: 10n * UNIT, commitment: "", sealed: new Uint8Array(), paid: false };
  const page = await show(createElement(Ticket, { ...props, world: { ...world, mine: [bet] }, market: longer }));
  assert.match(page.text(), /You sealed a pick for \$10/);
  await page.leave();
});
