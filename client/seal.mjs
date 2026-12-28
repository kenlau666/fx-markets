// Sealing a pick so that nobody can read it before betting closes, and anyone can after.
//
// The contract gets two things: a hash of the pick, and the pick itself under timelock
// encryption (drand's "tlock"). drand is a network of independent operators that publishes
// one signature every three seconds. That signature is the decryption key for whatever was
// sealed to its round, so the key doesn't exist until the round's time comes.
import { hash } from "@stellar/stellar-sdk";
import { Buffer } from "buffer";
import { mainnetClient, roundAt, timelockDecrypt, timelockEncrypt } from "tlock-js";
import { address, withRetries } from "./stellar.mjs";

/**
 * Seconds between betting closing and seals opening. A ledger's clock can run a little
 * behind real time, so without a gap a bet could still land after the first seals open.
 */
export const SEAL_MARGIN = 30;

const network = mainnetClient();
/**
 * drand limits how often it may be asked, and its answers never change: every bet needs the
 * chain's details, and every seal in a market the same round's key. So ask once for each.
 */
const drand = {
  options: network.options,
  latest: () => network.latest(),
  get: remember((/** @type {number} */ round) => network.get(round)),
  chain: () => ({ baseUrl: network.chain().baseUrl, info: chainInfo }),
};
const chainInfo = remember(() => network.chain().info());

/**
 * Keep the answer to each question, but not a failure.
 * @template {any[]} Q, A
 * @param {(...question: Q) => Promise<A>} ask
 * @returns {(...question: Q) => Promise<A>}
 */
function remember(ask) {
  const answers = new Map();
  return (...question) => {
    const [key] = question;
    let answer = answers.get(key);
    if (!answer) {
      answers.set(key, (answer = withRetries(() => ask(...question), { tries: 4 })));
      answer.catch(() => answers.delete(key));
    }
    return answer;
  };
}

/** @typedef {"Stronger" | "Weaker"} Side */
/** @typedef {{ contract: string, marketId: number, user: string }} BetOwner */

/**
 * The hash the contract checks when a pick is opened; see `commitment_hash` there.
 * @param {BetOwner} bet @param {Side} side @param {Uint8Array} salt
 */
export function commitmentHash({ contract, marketId, user }, side, salt) {
  if (salt.length !== 32) throw new Error("the salt must be 32 bytes");
  const id = Buffer.alloc(8);
  id.writeBigUInt64BE(BigInt(marketId));
  return hash(
    Buffer.concat([
      address(contract).toXDR(),
      id,
      address(user).toXDR(),
      Buffer.from([side === "Stronger" ? 1 : 0]),
      salt,
    ]),
  );
}

/** The drand round whose signature opens a market's seals. @param {number} closeAt Unix seconds. */
export async function sealRound(closeAt) {
  return roundAt((closeAt + SEAL_MARGIN) * 1000, await drand.chain().info()) + 1;
}

/**
 * Ask drand for a round's signature, which is the decryption key. Undefined while it isn't out.
 * This is what keeps picks private: `openSeal` refusing early is only a check of the clock.
 * @param {number} round
 * @returns {Promise<string | undefined>}
 */
export async function drandKey(round) {
  const { hash: chain } = await drand.chain().info();
  const r = await fetch(`https://api.drand.sh/${chain}/public/${round}`);
  if (r.ok) return (await r.json()).signature;
  if (r.status === 404 || r.status === 425) return undefined;
  throw new Error(`drand answered ${r.status}`);
}

/**
 * Seal a pick until `closeAt`. Everything here happens on the bettor's own machine; only
 * the two results go to the network.
 * @param {BetOwner} bet @param {Side} side @param {number} closeAt Unix seconds.
 * @returns {Promise<{ commitment: Uint8Array, sealed: Uint8Array }>}
 */
export async function sealPick(bet, side, closeAt) {
  const salt = crypto.getRandomValues(new Uint8Array(32));
  const pick = Buffer.concat([Buffer.from([side === "Stronger" ? 1 : 0]), salt]);
  const sealed = Buffer.from(await timelockEncrypt(await sealRound(closeAt), pick, drand), "utf8");
  return { commitment: commitmentHash(bet, side, salt), sealed };
}

/**
 * Decrypt a sealed pick. Fails if it is too early, or if the seal holds no pick.
 * @param {Uint8Array} sealed
 * @returns {Promise<{ side: Side, salt: Uint8Array }>}
 */
export async function openSeal(sealed) {
  const pick = await timelockDecrypt(Buffer.from(sealed).toString("utf8"), drand);
  if (pick.length !== 33 || pick[0] > 1) throw new Error("this seal does not hold a pick");
  return { side: pick[0] === 1 ? "Stronger" : "Weaker", salt: new Uint8Array(pick.subarray(1)) };
}
