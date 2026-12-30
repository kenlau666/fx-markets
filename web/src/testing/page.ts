// A page without a browser: the app's own modules, compiled by Vite and run on jsdom.
import { JSDOM } from "jsdom";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ReactElement } from "react";
import { type Plugin, createServer } from "vite";

const { window } = new JSDOM("<!doctype html><div id=root></div>", { url: "https://app.test/", pretendToBeVisual: true });
/** What the tests set: is this a phone? */
export const device = { phone: false };

// What the app asks of a browser and jsdom doesn't have.
Object.assign(window, {
  matchMedia: (query: string) => ({ matches: device.phone && query.includes("coarse"), addEventListener() {}, removeEventListener() {} }),
  scrollTo() {},
});
Object.assign(window.HTMLDialogElement.prototype, { showModal(this: HTMLDialogElement) { this.open = true; } });
for (const name of ["window", "document", "location", "localStorage", "matchMedia", "HTMLElement", "addEventListener", "removeEventListener", "innerHeight", "requestAnimationFrame", "cancelAnimationFrame", "setInterval", "clearInterval"]) {
  Object.defineProperty(globalThis, name, { value: (window as any)[name], configurable: true, writable: true });
}
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/** Node can't see the names in the wallet's CommonJS package. A browser bundle can. */
const SDK = "@stellar/varial-sdk";
(globalThis as any).varialSdk = createRequire(import.meta.url)(SDK);
const sdkNames: Plugin = {
  name: "sdk-names", enforce: "pre",
  resolveId: (id) => (id === SDK ? "\0sdk" : undefined),
  load: (id) => (id === "\0sdk" ? Object.keys((globalThis as any).varialSdk).filter((k) => k !== "default").map((k) => `export const ${k} = globalThis.varialSdk.${k};`).join("\n") : undefined),
};

/** The client's functions that a test replaces, by name. The rest stay real. Set them before loading what uses them. */
export const standIns: Partial<Record<(typeof REPLACEABLE)[number], (...args: any[]) => unknown>> = {};
const REPLACEABLE = ["placeBet", "setLine", "invoke", "read", "rpcServer", "sendAndWait"] as const;
const CLIENT = "@fx-markets/client";
Object.assign(globalThis, { standIns });
const clientStandIns: Plugin = {
  name: "client-stand-ins", enforce: "pre",
  resolveId: (id) => (id === CLIENT ? "\0client" : undefined),
  load: (id) => (id === "\0client" ? [
    `import * as real from ${JSON.stringify(import.meta.resolve(CLIENT))};`,
    `export * from ${JSON.stringify(import.meta.resolve(CLIENT))};`,
    ...REPLACEABLE.map((k) => `export const ${k} = (...args) => (globalThis.standIns.${k} ?? real.${k})(...args);`),
  ].join("\n") : undefined),
};

// Test files run side by side, and two servers must not fill one cache.
const cacheDir = mkdtempSync(join(tmpdir(), "fx-markets-test-"));
const vite = await createServer({
  cacheDir,
  root: fileURLToPath(new URL("../..", import.meta.url)), logLevel: "error", appType: "custom", plugins: [sdkNames, clientStandIns], ssr: { noExternal: [SDK] },
  server: { middlewareMode: true, ws: false, watch: null }, optimizeDeps: { noDiscovery: true },
});
/** One of the app's modules, by its name in src. */
export const load = <T>(name: string) => vite.ssrLoadModule(`/src/${name}`) as Promise<T>;
export const close = async () => { await vite.close(); window.close(); rmSync(cacheDir, { recursive: true, force: true }); };

/** Show this on the page, in place of what was there. */
export async function show(element: ReactElement) {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const box = window.document.createElement("div");
  window.document.body.replaceChildren(box);
  const root = createRoot(box);
  await act(async () => root.render(element));
  return {
    text: () => box.textContent ?? "",
    button: (name: RegExp) => {
      const found = [...box.querySelectorAll("button")].find((b) => name.test(b.getAttribute("aria-label") ?? b.textContent ?? ""));
      if (!found) throw new Error(`No button ${name} in: ${box.textContent}`);
      return found;
    },
    press: (b: HTMLElement) => act(async () => b.click()),
    leave: () => act(async () => root.unmount()),
  };
}

/** Stands in for the Varial extension: answers the page's messages the way it does. */
export function fakeVarial(answer: (message: { type: string; [key: string]: unknown }) => object) {
  const asked: string[] = [];
  window.postMessage = ((message: any) => {
    if (message?.source !== "FREIGHTER_EXTERNAL_MSG_REQUEST") return;
    asked.push(message.type);
    const data = { source: "FREIGHTER_EXTERNAL_MSG_RESPONSE", messagedId: message.messageId, ...answer(message) };
    setTimeout(() => window.dispatchEvent(new window.MessageEvent("message", { data, source: window as any })));
  }) as typeof window.postMessage;
  return asked;
}
