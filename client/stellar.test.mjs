import assert from "node:assert/strict";
import { test } from "node:test";
import { TxError, isTemporary, sendAndWait, withRetries } from "./index.mjs";

const wait = async () => {};
const busy = { code: -32004, message: "preflight queue full; retry later" };
const http = (/** @type {number} */ status) => Object.assign(new Error("Request failed"), { response: { status } });

test("a busy or failing server is temporary; a refusal is not", () => {
  for (const e of [busy, http(429), http(503), new TypeError("fetch failed")]) assert.equal(isTemporary(e), true);
  for (const e of [{ code: -32602, message: "invalid parameters" }, http(400), http(404)]) assert.equal(isTemporary(e), false);
});

test("temporary failures are retried, with longer and longer waits", async () => {
  let calls = 0;
  const waits = /** @type {number[]} */ ([]);
  const answer = await withRetries(async () => {
    if (++calls < 5) throw busy;
    return "ok";
  }, { wait: async (ms) => waits.push(ms) });
  assert.equal(answer, "ok");
  assert.equal(calls, 5);
  waits.forEach((ms, i) => assert.ok(ms >= 250 * 2 ** i && ms <= 750 * 2 ** i, `wait ${i} was ${ms} ms`));
});

test("other failures are thrown at once, and retries run out", async () => {
  let calls = 0;
  const fail = (/** @type {any} */ e) => withRetries(async () => { calls++; throw e; }, { wait, tries: 3 });
  await assert.rejects(fail(http(400)));
  assert.equal(calls, 1);
  await assert.rejects(fail(busy), (e) => e === busy);
  assert.equal(calls, 4);
});

/**
 * An RPC server that gives these answers in turn, repeating the last.
 * @param {any[]} sends @param {any[]} [lookups] @returns {any}
 */
function fakeServer(sends, lookups = [{ status: "SUCCESS", returnValue: 7 }]) {
  const next = (/** @type {any[]} */ list) => {
    const a = list.length > 1 ? list.shift() : list[0];
    if (a instanceof Error || a.code) throw a;
    return a;
  };
  const server = {
    sent: 0,
    sendTransaction: async () => { server.sent++; return next(sends); },
    getTransaction: async () => next(lookups),
  };
  return server;
}
const now = Math.floor(Date.now() / 1000);
/** @returns {any} */
const tx = (maxTime = now + 60) => ({ hash: () => new Uint8Array(32), timeBounds: { maxTime: String(maxTime) } });
const outcome = (/** @type {string} */ o) => (/** @type {any} */ e) => e instanceof TxError && e.outcome === o;

test("a transaction the network refused is offered again", async () => {
  const server = fakeServer([busy, { status: "TRY_AGAIN_LATER" }, { status: "PENDING" }]);
  assert.equal((await sendAndWait(server, tx(), "bet", wait)).returnValue, 7);
  assert.equal(server.sent, 3);
});

test("a transaction that may have arrived is looked for, never sent again", async () => {
  const server = fakeServer([new TypeError("fetch failed")], [{ status: "NOT_FOUND" }, new TypeError("fetch failed"), { status: "SUCCESS" }]);
  await sendAndWait(server, tx(), "bet", wait);
  assert.equal(server.sent, 1);
});

test("failed, refused, expired and unknown are told apart", async () => {
  const pending = [{ status: "PENDING" }];
  const failed = { status: "FAILED", resultXdr: { result: { type: "txFailed" } } };
  await assert.rejects(sendAndWait(fakeServer(pending, [failed]), tx(), "bet", wait), outcome("failed"));
  const badSequence = { status: "ERROR", errorResult: { result: { type: "txBadSeq" } } };
  await assert.rejects(sendAndWait(fakeServer([badSequence]), tx(), "bet", wait), outcome("refused"));
  // Not found is only final once a ledger has closed after the transaction's time limit.
  const lookups = [{ status: "NOT_FOUND", latestLedgerCloseTime: String(now + 60) }, { status: "NOT_FOUND", latestLedgerCloseTime: String(now + 61) }];
  await assert.rejects(sendAndWait(fakeServer(pending, lookups), tx(), "bet", wait), outcome("expired"));
  assert.equal(lookups.length, 1);
  await assert.rejects(sendAndWait(fakeServer(pending, [http(503)]), tx(now - 61), "bet", wait), outcome("unknown"));
});
