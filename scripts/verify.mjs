// Anyone can run this: checks every mirrored price against mainnet Reflector at
// the same timestamp. No keys needed.
//
//   node verify.mjs            # last 20 periods, all currencies
//   node verify.mjs BRL NGN    # only these currencies
import { MAINNET, TESTNET, assetScVal, fmtTime, mirrorAssets, read, u32, u64 } from "./lib.mjs";

const codes = process.argv.slice(2).length ? process.argv.slice(2) : await mirrorAssets();
let checked = 0;
let mismatched = 0;
let missingOnMainnet = 0;

for (const code of codes) {
  const mirrored = (await read(TESTNET, TESTNET.mirror, "prices", assetScVal(code), u32(20))) ?? [];
  for (const m of mirrored) {
    const ts = Number(m.timestamp);
    const main = await read(MAINNET, MAINNET.oracle, "price", assetScVal(code), u64(ts));
    checked++;
    if (!main) {
      missingOnMainnet++; // older than mainnet's ~24 h history
      continue;
    }
    if (BigInt(main.price) !== BigInt(m.price) || Number(main.timestamp) !== ts) {
      mismatched++;
      console.log(`MISMATCH ${code} ${fmtTime(ts)} mirror=${m.price} mainnet=${main.price}`);
    }
  }
  const latest = mirrored[0];
  console.log(
    `${code.padEnd(4)} ${mirrored.length} records` +
      (latest ? `, latest ${fmtTime(Number(latest.timestamp))} = ${fmtUsdPer(latest.price)}` : ""),
  );
}

const last = Number(await read(TESTNET, TESTNET.mirror, "last_timestamp"));
const ageMin = last ? Math.round((Date.now() / 1000 - last) / 60) : null;
console.log(`\nmirror's latest period: ${last ? `${fmtTime(last)} (${ageMin} min ago)` : "none"}`);
console.log(`checked ${checked}, mismatched ${mismatched}, too old to check ${missingOnMainnet}`);
if (mismatched) process.exit(1);
if (checked - missingOnMainnet === 0) {
  // Nothing was compared, so this is not a pass.
  console.log("FAIL: no mirrored price could be compared with mainnet. Is the relayer running?");
  process.exit(2);
}
if (ageMin > 15) console.log("WARNING: the mirror is stale; start the relayer (npm run relay).");
console.log("PASS");

// 14-decimal "USD per 1 unit" -> "units per 1 USD", the way people quote FX.
function fmtUsdPer(raw) {
  const usdPerUnit = Number(BigInt(raw)) / 1e14;
  return `${(1 / usdPerUnit).toFixed(4)} per USD`;
}
