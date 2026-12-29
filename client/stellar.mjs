// Talking to Stellar RPC: reads, transactions and value encoding.
import {
  Account,
  Address,
  Contract,
  Keypair,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { Buffer } from "buffer";

// Undefined in a browser, where the defaults below apply.
const env = typeof process === "undefined" ? {} : process.env;

/** @typedef {{ rpcUrl: string, passphrase: string }} Network */

/**
 * Whoever signs: a key we hold, or a wallet that returns the signed XDR. A wallet asks its owner
 * first, which takes time, unless `asks` is false.
 * @typedef {Keypair | { publicKey: () => string, signTransaction: (xdr: string) => Promise<string>, asks?: boolean }} Signer
 */

export const MAINNET = {
  rpcUrl: env.MAINNET_RPC_URL ?? "https://mainnet.sorobanrpc.com",
  passphrase: "Public Global Stellar Network ; September 2015",
  // Reflector FX oracle on mainnet (base USD, 14 decimals, 300 s resolution).
  oracle: env.MAINNET_ORACLE ?? "CBKGPWGKSKZF52CFHMTRR23TBWTPMRDIYZ4O2P5VS65BMHYH4DXMCJZC",
  // Reflector's oracle of crypto prices on exchanges, with the same base, decimals and resolution.
  cryptoOracle: env.MAINNET_CRYPTO_ORACLE ?? "CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN",
};

export const TESTNET = {
  rpcUrl: env.TESTNET_RPC_URL ?? "https://soroban-testnet.stellar.org",
  passphrase: "Test SDF Network ; September 2015",
  mirror: env.MIRROR_ORACLE ?? "CAHAQWNV6FOY6HPNZODX6246HVUNOWJEMBDTMCMCNRAIHZX2PXULPCRR",
};

/** @param {number | bigint} n */
export const u64 = (n) => nativeToScVal(BigInt(n), { type: "u64" });
/** @param {number} n */
export const u32 = (n) => nativeToScVal(n, { type: "u32" });
/** @param {number | bigint} n */
export const i128 = (n) => nativeToScVal(BigInt(n), { type: "i128" });
/** @param {string} id An account (G...) or contract (C...). */
export const address = (id) => new Address(id).toScVal();
/** @param {string} s */
export const symbol = (s) => xdr.ScVal.scvSymbol(s);

/**
 * Reflector's `Asset::Other(Symbol)`.
 * @param {string} code
 */
export const assetScVal = (code) => xdr.ScVal.scvVec([symbol("Other"), symbol(code)]);

/** @param {number} ts Unix seconds. */
export const fmtTime = (ts) => new Date(ts * 1000).toISOString().replace(".000Z", "Z");

/** @param {number} ms */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The public RPC servers shed load now and then ("preflight queue full; retry later").
const BUSY = -32004;
const INTERNAL = -32603;
const TIMED_OUT = -32001;

/**
 * Might the same request work in a moment? True for a busy or failing server and for a
 * dropped connection; false for a request the server understood and refused.
 * @param {any} e
 */
export function isTemporary(e) {
  if (e?.code !== undefined && typeof e.code === "number") return [BUSY, INTERNAL, TIMED_OUT].includes(e.code);
  const status = e?.response?.status;
  return status === undefined || status === 408 || status === 429 || status >= 500;
}

/**
 * Try again while the failure is temporary, waiting about 0.5, 1, 2, 4 and 8 seconds.
 * Only for requests that are safe to repeat.
 * @template T
 * @param {() => Promise<T>} fn
 * @param {{ tries?: number, wait?: (ms: number) => Promise<unknown> }} [opts]
 * @returns {Promise<T>}
 */
export async function withRetries(fn, { tries = 6, wait = sleep } = {}) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= tries || !isTemporary(e)) throw e;
      await wait(500 * 2 ** (i - 1) * (0.5 + Math.random())); // spread out, so callers don't return together
    }
  }
}

/** The SDK's RPC client, except that it retries every request but `sendTransaction`. */
class PatientServer extends rpc.Server {
  /** @param {string} url */
  constructor(url) {
    super(url, { timeout: 30_000 });
    const { httpClient } = this;
    const post = httpClient.post.bind(httpClient);
    httpClient.post = /** @type {typeof httpClient.post} */ (async (address, body, config) => {
      const ask = async () => {
        const answer = await post(address, body, config);
        const error = /** @type {any} */ (answer.data)?.error;
        // The SDK would throw this as a plain object, which prints as [object Object].
        if (error) throw Object.assign(new Error(error.message), { code: error.code });
        return answer;
      };
      return body?.method === "sendTransaction" ? ask() : withRetries(ask);
    });
  }

  /** The SDK's version reports every failure as "Account not found". @param {string} id */
  async getAccount(id) {
    const { entries } = await this.getLedgerEntries(
      xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(id).xdrPublicKey() })),
    );
    const entry = entries[0]?.val;
    if (entry?.type !== "account") throw new Error(`Account not found: ${id}`);
    return new Account(id, entry.value.seqNum.toString());
  }
}

/** @type {Map<string, PatientServer>} */
const servers = new Map();
/** The RPC client for a network. @param {{ rpcUrl: string }} net @returns {rpc.Server} */
export function rpcServer({ rpcUrl }) {
  let server = servers.get(rpcUrl);
  if (!server) servers.set(rpcUrl, (server = new PatientServer(rpcUrl)));
  return server;
}

/**
 * A transaction that didn't succeed. What to do next depends on the outcome:
 * - "refused": the network didn't take it, so nothing happened.
 * - "failed": it ran in a ledger and was undone.
 * - "expired": its time ran out and it is in no ledger, so it never will be.
 * - "unknown": it may have gone through. Look at the chain before trying again.
 */
export class TxError extends Error {
  /**
   * @param {string} message
   * @param {"refused" | "failed" | "expired" | "unknown"} outcome
   * @param {string} hash
   */
  constructor(message, outcome, hash) {
    super(message);
    this.name = "TxError";
    this.outcome = outcome;
    this.hash = hash;
  }
}

/** Outcomes after which the same transaction can safely be made again: it is in no ledger, for good. */
export const NEVER_RAN = /** @type {const} */ (["refused", "expired"]);
/** Outcomes after which nothing has changed on the chain, apart from a fee. */
export const CHANGED_NOTHING = /** @type {const} */ ([...NEVER_RAN, "failed"]);

/**
 * Do something that sends a transaction, and do it again only after the given outcomes.
 * Any other error is thrown at once: the transaction may have gone through.
 * @template T
 * @param {() => Promise<T>} fn
 * @param {{ after: readonly TxError["outcome"][], tries: number, pause: (tries: number) => Promise<unknown>,
 *   onRetry?: (e: TxError) => void }} opts `pause` gets the number of tries so far.
 * @returns {Promise<T>}
 */
export async function sendAgain(fn, { after, tries, pause, onRetry }) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof TxError) || !after.includes(e.outcome) || i === tries) throw e;
      onRetry?.(e);
      await pause(i);
    }
  }
}

/**
 * Read-only contract call through simulation. Nothing is signed or sent.
 * @param {Network} net
 * @param {string} contractId
 * @param {string} method
 * @param {...xdr.ScVal} args
 * @returns {Promise<any>}
 */
export async function read(net, contractId, method, ...args) {
  // Any well-formed account works as the source of a simulation.
  const source = new Account(Keypair.random().publicKey(), "0");
  const tx = new TransactionBuilder(source, { fee: "100", networkPassphrase: net.passphrase })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await rpcServer(net).simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`${method}: ${sim.error}`);
  return sim.result ? scValToNative(sim.result.retval) : undefined;
}

/**
 * Read a contract's persistent storage entries directly, many per request.
 * Results are in the order of `keys`; a missing entry is undefined.
 * @param {Network} net
 * @param {string} contractId
 * @param {xdr.ScVal[]} keys
 * @returns {Promise<any[]>}
 */
export async function readEntries(net, contractId, keys) {
  const ledgerKeys = keys.map((key) => entryKey(contractId, key));
  const found = new Map();
  const PER_REQUEST = 200; // the RPC limit
  const requests = [];
  for (let i = 0; i < ledgerKeys.length; i += PER_REQUEST) {
    requests.push(rpcServer(net).getLedgerEntries(...ledgerKeys.slice(i, i + PER_REQUEST)));
  }
  for (const { entries } of await Promise.all(requests)) {
    for (const e of entries) {
      if (e.val.type === "contractData") found.set(e.key.toXDR("base64"), scValToNative(e.val.contractData.val));
    }
  }
  return ledgerKeys.map((k) => found.get(k.toXDR("base64")));
}

/** @param {string} contractId @param {xdr.ScVal} key */
const entryKey = (contractId, key) =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contractId).toScAddress(),
      key,
      durability: xdr.ContractDataDurability.persistent,
    }),
  );

/**
 * Sign and submit a contract call, then wait for the result.
 * @param {Network} net
 * @param {string} contractId
 * @param {Signer} signer
 * @param {string} method
 * @param {...xdr.ScVal} args
 */
export function invoke(net, contractId, signer, method, ...args) {
  return submit(net, signer, new Contract(contractId).call(method, ...args), method);
}

/**
 * More storage than the simulation used: keys the call may turn out to need, and the size
 * each may have. If someone else fills one first, the network still counts its size as
 * written by this transaction, so without the bytes the call fails even if it found a slot.
 * @template K
 * @typedef {{ keys: K[], bytesEach: number }} Spare
 */

/**
 * `invoke`, for a call whose storage slots depend on what lands before it. A transaction
 * names the storage it may write in advance, so name more of it than the simulation did.
 * @param {Network} net
 * @param {string} contractId
 * @param {Signer} signer
 * @param {string} method
 * @param {xdr.ScVal[]} args
 * @param {(simulated: any) => Spare<xdr.ScVal>} spare Given the simulation's result.
 */
export function invokeWithSpare(net, contractId, signer, method, args, spare) {
  return submit(net, signer, new Contract(contractId).call(method, ...args), method, (simulated) => {
    const { keys, bytesEach } = spare(simulated);
    return { keys: keys.map((key) => entryKey(contractId, key)), bytesEach };
  });
}

/** The network drops a transaction it hasn't fitted in after about four ledgers (20 s). */
const TX_SECONDS = 40;
/** The same, when someone has to read it and approve it in a wallet first. */
export const WALLET_TX_SECONDS = 180;
/** Most we offer to get into a busy ledger, in stroops (0.01 XLM). The network charges the going rate. */
export const INCLUSION_FEE = "100000";
const SUBMIT_TRIES = 3;
/** Offered per spare slot, in stroops. Several times the going rate; what isn't used comes back. */
const SPARE_SLOT_FEE = 5_000n;
/** Extra instructions for a call that runs on a different state than it was simulated on. */
const INSTRUCTION_LEEWAY = 2_000_000;

/** @param {Signer} signer @returns {signer is Exclude<Signer, Keypair>} */
const isWallet = (signer) => "signTransaction" in signer;

/**
 * The transaction with this signer's signature on it.
 * @param {Network} net
 * @param {import("@stellar/stellar-sdk").Transaction} tx
 * @param {Signer} signer
 */
export async function signedBy(net, tx, signer) {
  if (isWallet(signer)) {
    const xdr = await signer.signTransaction(tx.toXDR());
    return /** @type {import("@stellar/stellar-sdk").Transaction} */ (TransactionBuilder.fromXDR(xdr, net.passphrase));
  }
  tx.sign(signer);
  return tx;
}

/**
 * Sign and submit one Soroban operation (call, upload, deploy) and wait for it. If it
 * certainly never reached a ledger, it is built again and sent again.
 * @param {Network} net
 * @param {Signer} signer
 * @param {xdr.Operation} op
 * @param {string} [label] Named in errors.
 * @param {(simulated: any) => Spare<xdr.LedgerKey>} [spare] See `invokeWithSpare`.
 * @returns {Promise<{ hash: string, value: any }>}
 */
export function submit(net, signer, op, label = "transaction", spare = undefined) {
  return sendAgain(() => submitOnce(net, signer, op, label, spare), {
    after: NEVER_RAN, tries: SUBMIT_TRIES, pause: () => sleep(1000 * Math.random()),
  });
}

/**
 * @param {Network} net
 * @param {Signer} signer
 * @param {xdr.Operation} op
 * @param {string} label
 * @param {(simulated: any) => Spare<xdr.LedgerKey>} [spare]
 */
async function submitOnce(net, signer, op, label, spare) {
  const server = rpcServer(net);
  const source = await server.getAccount(signer.publicKey());
  const tx = new TransactionBuilder(source, { fee: INCLUSION_FEE, networkPassphrase: net.passphrase })
    .addOperation(op)
    .setTimeout(isWallet(signer) && signer.asks !== false ? WALLET_TX_SECONDS : TX_SECONDS)
    .build();
  const sim = await server.simulateTransaction(tx, spare && { cpuInstructions: INSTRUCTION_LEEWAY });
  if (rpc.Api.isSimulationError(sim)) throw new Error(`${label}: ${sim.error}`);
  if (spare) {
    const { keys, bytesEach } = spare(sim.result && scValToNative(sim.result.retval));
    const { resources, resourceFee } = sim.transactionData.build();
    sim.transactionData
      .appendFootprint([], keys)
      .setResources(resources.instructions, resources.diskReadBytes, resources.writeBytes + keys.length * bytesEach)
      .setResourceFee((resourceFee + BigInt(keys.length) * SPARE_SLOT_FEE).toString());
  }
  const prepared = rpc.assembleTransaction(tx, sim).build();
  const { hash, returnValue } = await sendAndWait(server, await signedBy(net, prepared, signer), label);
  return { hash, value: returnValue ? scValToNative(returnValue) : undefined };
}

/**
 * Submit a signed transaction and wait until its fate is certain: it is in a ledger, or its
 * time limit has passed without it. It is offered again only if the network refused it.
 * @param {rpc.Server} server
 * @param {import("@stellar/stellar-sdk").Transaction} tx Needs a time limit.
 * @param {string} label Named in errors.
 * @param {(ms: number) => Promise<unknown>} [wait]
 */
export async function sendAndWait(server, tx, label, wait = sleep) {
  const hash = Buffer.from(tx.hash()).toString("hex");
  const expires = Number(tx.timeBounds?.maxTime);
  if (!expires) throw new Error(`${label}: a transaction needs a time limit`);
  const clock = () => Date.now() / 1000;

  for (;;) {
    let busy;
    try {
      const sent = await server.sendTransaction(tx);
      if (sent.status === "ERROR") {
        throw new TxError(`${label}: refused, ${sent.errorResult?.result.type ?? "no reason given"} (${hash})`, "refused", hash);
      }
      busy = sent.status === "TRY_AGAIN_LATER";
    } catch (e) {
      if (e instanceof TxError) throw e;
      // Only a full queue means that it was certainly not taken. After any other temporary
      // error, such as a timeout or a failure inside the server, it may have been.
      if (!isTemporary(e)) throw e;
      const { code, response } = /** @type {any} */ (e);
      busy = code === BUSY || response?.status === 429;
    }
    if (!busy) break;
    if (clock() > expires) throw new TxError(`${label}: the network was too busy to take it (${hash})`, "refused", hash);
    await wait(1000 + 2000 * Math.random());
  }

  while (clock() < expires + TX_SECONDS) {
    const found = await server.getTransaction(hash).catch(() => undefined);
    if (found?.status === "SUCCESS") return { hash, returnValue: found.returnValue };
    if (found?.status === "FAILED") {
      throw new TxError(`${label}: FAILED, ${found.resultXdr.result.type} (${hash})`, "failed", hash);
    }
    if (found && Number(found.latestLedgerCloseTime) > expires) {
      throw new TxError(`${label}: expired before it reached a ledger (${hash})`, "expired", hash);
    }
    await wait(1000);
  }
  throw new TxError(`${label}: no answer from the network, so it may have gone through (${hash})`, "unknown", hash);
}
