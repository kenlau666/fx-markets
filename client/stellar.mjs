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

// Undefined in a browser, where the defaults below apply.
const env = typeof process === "undefined" ? {} : process.env;

/** @typedef {{ rpcUrl: string, passphrase: string }} Network */

export const MAINNET = {
  rpcUrl: env.MAINNET_RPC_URL ?? "https://mainnet.sorobanrpc.com",
  passphrase: "Public Global Stellar Network ; September 2015",
  // Reflector FX oracle on mainnet (base USD, 14 decimals, 300 s resolution).
  oracle: env.MAINNET_ORACLE ?? "CBKGPWGKSKZF52CFHMTRR23TBWTPMRDIYZ4O2P5VS65BMHYH4DXMCJZC",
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

/**
 * Read-only contract call through simulation. Nothing is signed or sent.
 * @param {Network} net
 * @param {string} contractId
 * @param {string} method
 * @param {...xdr.ScVal} args
 * @returns {Promise<any>}
 */
export async function read(net, contractId, method, ...args) {
  const server = new rpc.Server(net.rpcUrl);
  // Any well-formed account works as the source of a simulation.
  const source = new Account(Keypair.random().publicKey(), "0");
  const tx = new TransactionBuilder(source, { fee: "100", networkPassphrase: net.passphrase })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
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
  const server = new rpc.Server(net.rpcUrl);
  const ledgerKeys = keys.map((key) =>
    xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: new Address(contractId).toScAddress(),
        key,
        durability: xdr.ContractDataDurability.persistent,
      }),
    ),
  );
  const found = new Map();
  const PER_REQUEST = 200; // the RPC limit
  for (let i = 0; i < ledgerKeys.length; i += PER_REQUEST) {
    const { entries } = await server.getLedgerEntries(...ledgerKeys.slice(i, i + PER_REQUEST));
    for (const e of entries) {
      if (e.val.type === "contractData") found.set(e.key.toXDR("base64"), scValToNative(e.val.contractData.val));
    }
  }
  return ledgerKeys.map((k) => found.get(k.toXDR("base64")));
}

/**
 * Sign and submit a contract call, then wait for the result.
 * @param {Network} net
 * @param {string} contractId
 * @param {Keypair} keypair
 * @param {string} method
 * @param {...xdr.ScVal} args
 */
export function invoke(net, contractId, keypair, method, ...args) {
  return submit(net, keypair, new Contract(contractId).call(method, ...args), method);
}

/**
 * Sign and submit one Soroban operation (call, upload, deploy) and wait for it.
 * @param {Network} net
 * @param {Keypair} keypair
 * @param {xdr.Operation} op
 * @param {string} [label] Named in errors.
 * @returns {Promise<{ hash: string, value: any }>}
 */
export async function submit(net, keypair, op, label = "transaction") {
  const server = new rpc.Server(net.rpcUrl);
  const source = await server.getAccount(keypair.publicKey());
  const tx = new TransactionBuilder(source, { fee: "1000", networkPassphrase: net.passphrase })
    .addOperation(op)
    .setTimeout(60)
    .build();
  const prepared = await server.prepareTransaction(tx);
  prepared.sign(keypair);
  const { hash, returnValue } = await sendAndWait(server, prepared, label);
  return { hash, value: returnValue ? scValToNative(returnValue) : undefined };
}

/**
 * Submit a signed transaction and wait until it is in a ledger.
 * @param {rpc.Server} server
 * @param {import("@stellar/stellar-sdk").Transaction | import("@stellar/stellar-sdk").FeeBumpTransaction} tx
 * @param {string} label Named in errors.
 */
export async function sendAndWait(server, tx, label) {
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") {
    throw new Error(`${label}: send failed ${JSON.stringify(sent.errorResult ?? sent)}`);
  }
  const done = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (done.status !== "SUCCESS") throw new Error(`${label}: ${done.status} (${sent.hash})`);
  return { hash: sent.hash, returnValue: done.returnValue };
}
