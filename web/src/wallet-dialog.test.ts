import assert from "node:assert/strict";
import { afterEach, after, test } from "node:test";
import { createElement } from "react";
import { close, device, load, show } from "./testing/page.ts";

const { WalletDialog } = await load<typeof import("./WalletDialog")>("WalletDialog.tsx");
after(close);
afterEach(() => { device.phone = false; });

let asked: string[] = [];
const ask = (what: string) => () => { asked.push(what); };
const dialog = () => {
  asked = [];
  return show(createElement(WalletDialog, {
    show: "missing", account: null, balance: undefined, busy: false,
    connect: ask("connect"), connectVarial: ask("varial"), tryIt: ask("test account"), disconnect: ask("disconnect"), collect: ask("collect"), onClose: () => {},
  }));
};

test("on a computer without the wallet, you can get it, or bet without one", async () => {
  const page = await dialog();
  assert.match(page.text(), /Get the Varial wallet/);
  await page.press(page.button(/^Try it without a wallet$/));
  assert.deepEqual(asked, ["test account"]);
  await page.leave();
});

test("on a phone, where no wallet can connect, the same window offers a test account", async () => {
  device.phone = true;
  const page = await dialog();
  assert.match(page.text(), /connects to this site only on a computer/);
  assert.doesNotMatch(page.text(), /Install the browser extension/);
  await page.press(page.button(/^Get a test account$/));
  assert.deepEqual(asked, ["test account"]);
  await page.leave();
});

test("the button at the top says what it leads to on this device", async () => {
  const { Splash } = await load<typeof import("./Splash")>("Splash.tsx");
  const top = async () => {
    const page = await show(createElement(Splash, { failed: false }));
    const text = page.text();
    await page.leave();
    return text;
  };
  assert.match(await top(), /Connect wallet/);
  device.phone = true;
  const phone = await top();
  assert.match(phone, /Start betting/);
  assert.doesNotMatch(phone, /Connect wallet/);
});
