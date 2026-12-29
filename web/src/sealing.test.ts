import assert from "node:assert/strict";
import { test } from "node:test";
import { type Market, TxError, UNIT } from "@fx-markets/client";
import { type Sealing, mayHaveLanded, pickStage, sealingState, stakeProblem } from "./sealing.ts";

const sealing: Sealing = { market: {} as Market, side: "Weaker", stake: 10n * UNIT, asks: true };

test("a bet the network went quiet about is unsure, until the chain shows it", () => {
  const sent = { ...sealing, commitment: "ab12" };
  assert.equal(sealingState(sealing, []), "sending");
  assert.equal(sealingState(sent, []), "sending");
  assert.equal(sealingState({ ...sent, hash: "ff" }, []), "placed");
  const quiet = { ...sent, error: { text: "", unsure: true } };
  assert.equal(sealingState(quiet, [{ commitment: "other" }]), "unsure");
  assert.equal(sealingState(quiet, [{ commitment: "ab12" }]), "placed");
});

test("a bet reported as failed still counts as placed if it is on the chain", () => {
  const failed = { ...sealing, commitment: "ab12", error: { text: "", unsure: false } };
  assert.equal(sealingState(failed, []), "failed");
  assert.equal(sealingState(failed, [{ commitment: "ab12" }]), "placed");
  assert.equal(sealingState({ ...failed, commitment: undefined }, [{ commitment: "ab12" }]), "failed");
});

test("a window left open stops saying that nobody can read the pick once anyone can", () => {
  const m = { closeAt: 1000 };
  assert.equal(pickStage(m, 999), "sealed");
  assert.equal(pickStage(m, 1000), "closed");
  assert.equal(pickStage(m, 1029), "closed");
  assert.equal(pickStage(m, 1030), "readable");
});

test("only an unknown outcome leaves room for doubt", () => {
  assert.equal(mayHaveLanded(new TxError("", "unknown", "")), true);
  for (const o of ["failed", "refused", "expired"] as const) assert.equal(mayHaveLanded(new TxError("", o, "")), false);
  assert.equal(mayHaveLanded(new Error("bet: HostError")), false);
});

test("the button says why a stake can't be bet", () => {
  const problem = (dollars: number, balance: number | null = 100) =>
    stakeProblem(BigInt(Math.round(dollars * 1e7)), UNIT, balance === null ? null : BigInt(balance) * UNIT);
  assert.equal(problem(0), "Enter a stake");
  assert.equal(problem(0.5), "The smallest stake is $1");
  assert.equal(problem(1), null);
  assert.equal(problem(101), "More than you have");
  assert.equal(problem(101, null), null); // the balance is still loading
});
