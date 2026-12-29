import assert from "node:assert/strict";
import { after, test } from "node:test";
import { type Market, type Side, UNIT, toOraclePrice } from "@fx-markets/client";
import { createElement } from "react";
import type { ViewProps } from "./App";
import { close, device, load, show } from "./testing/page.ts";
import type { World } from "./world.ts";

const { Board } = await load<typeof import("./Board")>("Board.tsx");
const { carriedSide, dropCarried } = await load<typeof import("./carry")>("carry.ts");
const { Ticket } = await load<typeof import("./Ticket")>("Ticket.tsx");
after(close);

const now = Math.floor(Date.now() / 1000);
const market = (id: number, more: Partial<Market> = {}): Market => ({
  id, currency: "BRL", strike: toOraclePrice(5.65), closeAt: now + 3600, settleAt: now + 7200, records: 6, minRecords: 6,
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

// "Weaker" is above on the chain: a weaker currency means more of it per dollar.
for (const [name, m] of [["a card", longer], ["the quick round", quick]] as const) {
  for (const [word, side] of [["Above", "Weaker"], ["Below", "Stronger"]] as [string, Side][]) {
    test(`${word} on ${name} opens that market with ${word.toLowerCase()} picked, and keeps it out of the address`, async () => {
      const page = await board();
      await page.press(page.button(m === quick ? new RegExp(`^ ?${word} ?5`) : new RegExp(`^${word} .*USD/BRL`)));
      assert.equal(location.hash, `#market-${m.id}`);
      assert.equal(carriedSide(m.id), side);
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
