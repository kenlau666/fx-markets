// Shared helpers for the mirror relayer and the verifier.
import {
  Account,
  Contract,
  Keypair,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

export const MAINNET = {
  rpcUrl: process.env.MAINNET_RPC_URL ?? "https://mainnet.sorobanrpc.com",
  passphrase: "Public Global Stellar Network ; September 2015",
  // Reflector FX oracle on mainnet (base USD, 14 decimals, 300 s resolution).
  oracle: process.env.MAINNET_ORACLE ?? "CBKGPWGKSKZF52CFHMTRR23TBWTPMRDIYZ4O2P5VS65BMHYH4DXMCJZC",
};

export const TESTNET = {
  rpcUrl: process.env.TESTNET_RPC_URL ?? "https://soroban-testnet.stellar.org",
  passphrase: "Test SDF Network ; September 2015",
  mirror: process.env.MIRROR_ORACLE ?? "CAHAQWNV6FOY6HPNZODX6246HVUNOWJEMBDTMCMCNRAIHZX2PXULPCRR",
};

/** Reflector's `Asset::Other(Symbol)` as an ScVal. */
export const assetScVal = (code) =>
  xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol(code)]);

/** Read-only contract call through simulation. Nothing is signed or sent. */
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
  return scValToNative(sim.result.retval);
}

/** Sign and submit a contract call, then wait for the result. */
export async function invoke(net, contractId, keypair, method, ...args) {
  const server = new rpc.Server(net.rpcUrl);
  const source = await server.getAccount(keypair.publicKey());
  const tx = new TransactionBuilder(source, { fee: "1000", networkPassphrase: net.passphrase })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(60)
    .build();
  const prepared = await server.prepareTransaction(tx);
  prepared.sign(keypair);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR") {
    throw new Error(`${method}: send failed ${JSON.stringify(sent.errorResult ?? sent)}`);
  }
  const done = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (done.status !== "SUCCESS") throw new Error(`${method}: ${done.status} (${sent.hash})`);
  return { hash: sent.hash, value: done.returnValue ? scValToNative(done.returnValue) : undefined };
}

export const u64 = (n) => nativeToScVal(BigInt(n), { type: "u64" });
export const u32 = (n) => nativeToScVal(n, { type: "u32" });
export const i128 = (n) => nativeToScVal(BigInt(n), { type: "i128" });

/** The mirror's asset codes, e.g. ["BRL", "MXN", ...]. */
export async function mirrorAssets() {
  const assets = await read(TESTNET, TESTNET.mirror, "assets");
  // scValToNative turns `Other(BRL)` into ["Other", "BRL"].
  return assets.map((a) => a[1]);
}

/** Last N mainnet Reflector records for one asset, newest first ([] if none). */
export async function mainnetPrices(code, records) {
  const out = await read(MAINNET, MAINNET.oracle, "prices", assetScVal(code), u32(records));
  return (out ?? []).map((p) => ({ price: BigInt(p.price), timestamp: Number(p.timestamp) }));
}

export const fmtTime = (ts) => new Date(ts * 1000).toISOString().replace(".000Z", "Z");
