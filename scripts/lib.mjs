// Shared helpers for the relayer, the verifier, the demo and the e2e run.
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
export function invoke(net, contractId, keypair, method, ...args) {
  return submit(net, keypair, new Contract(contractId).call(method, ...args), method);
}

/** Sign and submit one Soroban operation (call, upload, deploy) and wait for it. */
export async function submit(net, keypair, op, label = "transaction") {
  const server = new rpc.Server(net.rpcUrl);
  const source = await server.getAccount(keypair.publicKey());
  const tx = new TransactionBuilder(source, { fee: "1000", networkPassphrase: net.passphrase })
    .addOperation(op)
    .setTimeout(60)
    .build();
  const prepared = await server.prepareTransaction(tx);
  prepared.sign(keypair);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR") {
    throw new Error(`${label}: send failed ${JSON.stringify(sent.errorResult ?? sent)}`);
  }
  const done = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (done.status !== "SUCCESS") throw new Error(`${label}: ${done.status} (${sent.hash})`);
  return { hash: sent.hash, value: done.returnValue ? scValToNative(done.returnValue) : undefined };
}

export const u64 = (n) => nativeToScVal(BigInt(n), { type: "u64" });
export const u32 = (n) => nativeToScVal(n, { type: "u32" });
export const i128 = (n) => nativeToScVal(BigInt(n), { type: "i128" });

/** The mirror's asset codes, e.g. ["BRL", "MXN", ...]. */
export async function mirrorAssets(mirror = TESTNET.mirror) {
  const assets = await read(TESTNET, mirror, "assets");
  // scValToNative turns `Other(BRL)` into ["Other", "BRL"].
  return assets.map((a) => a[1]);
}

/** Last N mainnet Reflector records for one asset, newest first ([] if none). */
export async function mainnetPrices(code, records) {
  const out = await read(MAINNET, MAINNET.oracle, "prices", assetScVal(code), u32(records));
  return (out ?? []).map((p) => ({ price: BigInt(p.price), timestamp: Number(p.timestamp) }));
}

export const fmtTime = (ts) => new Date(ts * 1000).toISOString().replace(".000Z", "Z");

/**
 * One relay pass: copy every mainnet Reflector period newer than the mirror's
 * last_timestamp (and not older than `since`) into a testnet mirror, oldest first,
 * keeping mainnet's timestamps. Only the mirror's admin can write.
 * Returns the number of periods written.
 */
export async function relayOnce({ mirror = TESTNET.mirror, keypair, codes, since = 0, records = 20, log = console.log, warn = console.warn }) {
  const [allCodes, lastRaw] = await Promise.all([
    codes ?? mirrorAssets(mirror),
    read(TESTNET, mirror, "last_timestamp"),
  ]);
  const last = Math.max(Number(lastRaw), since - 1);

  // timestamp -> Map(code -> price)
  const byTs = new Map();
  const results = await Promise.allSettled(allCodes.map((c) => mainnetPrices(c, records)));
  results.forEach((r, i) => {
    if (r.status === "rejected") {
      warn(`  ${allCodes[i]}: mainnet read failed: ${r.reason.message}`);
      return;
    }
    for (const { timestamp, price } of r.value) {
      if (timestamp <= last) continue;
      if (!byTs.has(timestamp)) byTs.set(timestamp, new Map());
      byTs.get(timestamp).set(allCodes[i], price);
    }
  });

  const pending = [...byTs.keys()].sort((a, b) => a - b);
  for (const ts of pending) {
    const prices = byTs.get(ts);
    const assets = [...prices.keys()];
    const { hash } = await invoke(
      TESTNET,
      mirror,
      keypair,
      "set_prices",
      u64(ts),
      xdr.ScVal.scvVec(assets.map(assetScVal)),
      xdr.ScVal.scvVec(assets.map((c) => i128(prices.get(c)))),
    );
    log(`${fmtTime(ts)} wrote ${assets.length} prices  tx ${hash}`);
  }
  return pending.length;
}
