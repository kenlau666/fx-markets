# fx-markets (working name)

**Fixed-payout currency cover on Stellar.** Someone paid in dollars who spends in reais, pesos or naira can buy cover that pays a known amount if the dollar falls before they're paid. A seller locks the whole payout in the contract up front, and prices come from Reflector's FX oracle. Built for **Stellar Hacks: Full Orbit**.

**Try it:** `npm run app` opens the web app on live testnet data, and `npm run demo` runs a whole cover from start to payout. Neither needs keys or a wallet.

## Who it's for: an example

Ana is a freelancer in São Paulo. A US client will pay her **$2,000 on 15 January**. Today USD/BRL is about 5.71, so that's about R$11,420. If USD/BRL falls to 5.40, she gets R$10,800, which is **R$620 less**.

She buys cover on the series "**pays 10 TUSD per contract if USD/BRL is below 5.55 at 12:00 UTC on 15 Jan**":

- She buys 14 contracts from a seller's offer at 1.50 TUSD each, so she pays **21 TUSD**. The premium is illustrative; sellers set their own.
- The seller has already locked 14 × 10 = **140 TUSD** in the contract. That money can only go to Ana (if the cover triggers) or back to the seller (if it doesn't).
- If USD/BRL averages below 5.55 around 12:00 UTC on 15 Jan, Ana claims **140 TUSD**. After the 21 she paid, that's 119 TUSD, or about R$643 at 5.40, which makes up the R$620 she lost. Otherwise the seller keeps her 21 TUSD premium.

This is a fixed (binary) payout, not a full hedge. Ana knows exactly what she can get and what it costs before she buys, but a move from 5.71 to 5.60 costs her money and doesn't trigger the cover.

## How it works

1. **Create a series** (anyone): currency, strike, direction, payout per contract, close time and settlement time. The contract checks the terms. Trading must close before the first price it averages, so nobody can buy once part of the answer is public.
2. **Offer** (sellers): a premium per contract and a quantity. The seller's tokens for the full payout (`quantity × payout`) move into the contract. Unsold contracts can be cancelled until settlement.
3. **Buy** (buyers): pay the premium. Premiums are held in the contract until settlement.
4. **Settle** (anyone, 10 minutes after the settlement time): the contract averages the oracle's prices over a window ending at the settlement time (the series sets how many five-minute periods; the cover our keeper sells uses six). It only accepts prices stamped with exactly the period it asked for. A price equal to the strike never pays. If the oracle still lacks data 6 hours later, the series is **void**.
5. **Pay out** (anyone can trigger; money only goes to its owner):
   - **Triggered**: each buyer `claim`s the payout. Sellers `withdraw` their premiums (less a 1% fee) and any unsold collateral.
   - **Not triggered**: sellers `withdraw` their collateral and premiums (less the fee).
   - **Void**: buyers get their premiums back, sellers their collateral, and no fee is taken.

There is no admin. Nobody can change a series, move locked collateral, or pause payouts. The only settings are fixed at deployment: the token, the oracle, and a fee of at most 5% on earned premiums.

The oracle reports USD per 1 unit of a currency, so "USD/BRL below 5.55" is stored as "BRL above 1/5.55 USD".

## Live on testnet

| What | ID |
|---|---|
| Cover contract | [`CA33MXGTQKBBLX43LG4QAJR3IV24EGQEOUTOKD6RCRZ26X375BSXM4MF`](https://stellar.expert/explorer/testnet/contract/CA33MXGTQKBBLX43LG4QAJR3IV24EGQEOUTOKD6RCRZ26X375BSXM4MF) |
| TUSD (test USD, 7 decimals) | [`CDTE7HZGL4X4AK45CBW3QI4JTHMFTL7G6PMSIJWS37LY4MVWBJJ7XCH5`](https://stellar.expert/explorer/testnet/contract/CDTE7HZGL4X4AK45CBW3QI4JTHMFTL7G6PMSIJWS37LY4MVWBJJ7XCH5), issued by `GC5LVFOF…FBY4` |
| Mirror oracle | [`CAHAQWNV6FOY6HPNZODX6246HVUNOWJEMBDTMCMCNRAIHZX2PXULPCRR`](https://stellar.expert/explorer/testnet/contract/CAHAQWNV6FOY6HPNZODX6246HVUNOWJEMBDTMCMCNRAIHZX2PXULPCRR) |
| Test-dollar faucet | [`CC5UKZLCZ2GU2UX73ZN53WXBY6LE4VVB6B6FWZILPGUJQ4COAJIZO4CB`](https://stellar.expert/explorer/testnet/contract/CC5UKZLCZ2GU2UX73ZN53WXBY6LE4VVB6B6FWZILPGUJQ4COAJIZO4CB): 1,000 TUSD per account per day |
| Mirrored source | Reflector FX oracle on mainnet, `CBKGPWGKSKZF52CFHMTRR23TBWTPMRDIYZ4O2P5VS65BMHYH4DXMCJZC` |
| Currencies | BRL, MXN, ARS, COP, CLP, PEN, NGN, KES, ZAR, PHP, INR, TRY (USD per unit, 14 decimals, 5-minute periods) |

All IDs are also in [`deployments/testnet.json`](deployments/testnet.json).

**A complete cover, live on testnet (23 Dec 2026):** series #0, "pays 10 TUSD per contract if USD/BRL is below 5.659673 at 15:00 UTC". Fresh throwaway accounts: the seller offered 5 contracts at 2 TUSD and locked 50 TUSD; the buyer bought 3 for 6 TUSD. Mainnet Reflector's BRL price was flat at exactly 5.659673 from 14:40 to 15:10 UTC, so the 15-minute average equalled the strike and the cover **did not trigger** (a tie never pays). The buyer's claim was refused, the seller withdrew 55.94 TUSD (50 collateral + 6 premium − 0.06 fee), and the contract's balance went back to 0. Transaction hashes are in [`deployments/e2e-2026-12-23T1510.json`](deployments/e2e-2026-12-23T1510.json): [create](https://stellar.expert/explorer/testnet/tx/25a41cb1290768fcd959d4fa3f2ede4d2610680c4d8bd7555757cb6ef23b339b), [offer](https://stellar.expert/explorer/testnet/tx/3ee605cdfc2cf3777ddd10ad161fe939d965c68ffa6d597acf4e17121a1729ee), [buy](https://stellar.expert/explorer/testnet/tx/babd603bd946cb8db59ab82817e1749ba32e9b4ab5c969583890ac2fd7a5f539), [settle](https://stellar.expert/explorer/testnet/tx/cbdede9e4f9780dc0cb820893d6ffbea7ddab15ec4dd048dbcf2d9e4fb66f157), [withdraw](https://stellar.expert/explorer/testnet/tx/16d25fc51adb519b6a5ed5139a85fec42cc0ff15256591dbceaf3339fefe22a0).

**The one-command demo, run from a clean clone with no keys (23 Dec 2026):** USD/BRL was 5.6520 at 16:30 UTC. Series A paid if USD/BRL stayed below 5.6576 at 16:35, and series B only if it fell below 5.6463. Mainnet Reflector's price for 16:35 was 5.6520, so **A triggered** and **B didn't**. The buyer paid 35 TUSD in premiums and was paid 50 TUSD from A (ending with 115.00 of 100). The seller lost 50 TUSD of collateral on A, kept both premiums less the 1% fee (ending with 984.65 of 1000), the fee receiver got 0.35, and the contract ended at 0. Hashes are in [`deployments/demo-2026-12-23T1631.json`](deployments/demo-2026-12-23T1631.json), for example the [settlement of A](https://stellar.expert/explorer/testnet/tx/8488ecd1a5abf2f5e1fc867cee0c9c2c5e2e39b11ae93de7dd42ea67c0c48c28) and the [buyer's payout](https://stellar.expert/explorer/testnet/tx/3072f2e188013b21829037cb9eb8d041b1a6e575a3e2aee801ddfcefa9fa858b).

The earlier commit-reveal prediction market (`CAGLXAPS…LOZY`, 18 Dec) is retired; its run is kept in [`deployments/e2e-2026-12-18T0935.json`](deployments/e2e-2026-12-18T0935.json).

## What is real and what is a stand-in

| Part | On testnet | On mainnet |
|---|---|---|
| Cover contract | Real, deployed as above | Same code |
| Prices | Mainnet Reflector prices, copied by our relayer into a mirror oracle | Reflector directly, no relayer |
| Money | TUSD, a test token we issue | A real stablecoin such as USDC |
| Who sells cover | Anyone can. So there is always something to buy, our keeper sells 20 contracts per series at a rough model's price ([`client/pricing.mjs`](client/pricing.mjs)) | Anyone with stablecoins; pricing and liquidity are open questions |
| Accounts | A throwaway account the app keeps in your browser | A wallet; not built yet |

## Why a mirror oracle

Reflector's FX feed on **testnet** barely moves (a few changes a day), while the **mainnet** feed updates every 5 minutes. To settle on real prices, a relayer copies mainnet Reflector prices into `contracts/mirror-oracle` on testnet.

**What you have to trust, and how to check it:** only the relayer key can write prices, so it could write a false one. Each price keeps its mainnet timestamp, so anyone can compare the mirror with mainnet while mainnet still holds that history (about 24 hours):

```sh
npm run verify
```

`verify` needs no keys. It exits 0 if every mirrored price matches mainnet, 1 on any mismatch, and 2 if nothing could be compared (the relayer hasn't run in the last day). The mirror is only fresh while the relayer runs.

The relayer is hosted as a scheduled GitHub Actions job, [`keep.yml`](.github/workflows/keep.yml), that runs one pass every ten minutes. GitHub sometimes starts scheduled jobs late. That delays the rate the app shows, but not what a cover settles on: each pass also fetches any older price an open series still needs, from mainnet's 24-hour history. The same job settles due series and keeps cover on sale.

The mirror's read functions match Reflector v7 (`lastprice`, `price`, `prices`, `decimals`, `resolution`, `assets`, `last_timestamp`), so the cover contract points at the real Reflector oracle on mainnet without code changes.

## How to run

**The web app.** You need Node 22+; no wallet and no keys. It opens on <http://localhost:5173> and talks straight to Stellar testnet, with no server of ours in between:

```sh
npm run app
```

Say what you're paid, when, and what you spend. The chart shows what you'd end up with at any rate, with and without cover. "Create a test account" makes a testnet account in your browser with 1,000 test dollars, and then you can buy, sell, settle and claim for real on testnet.

**The whole story in one command.** Also only Node 22+; no keys, no Rust, no Stellar CLI:

```sh
npm run demo
```

It takes about 15 minutes, because it settles on a real price that doesn't exist yet when it starts. It:

1. creates five throwaway testnet accounts with Friendbot (token issuer, price relayer, seller, buyer, fee receiver);
2. issues its own TUSD test token, and deploys its own mirror oracle and cover contract from the WASM already on testnet (the same code hashes as the shared deployment, listed in `deployments/testnet.json`);
3. copies today's USD/BRL rate from Reflector on Stellar mainnet;
4. creates two series around that rate: **A** pays if USD/BRL stays below +0.1%, which is likely, and **B** pays only if it falls more than 0.1%, which is unlikely. The seller locks 100 TUSD of payouts in each, and the buyer buys 5 contracts of each;
5. waits for the settlement price, settles both, checks the price matches mainnet Reflector, pays out, and checks every balance to the last unit, including that the contract ends with 0.

To keep it short, the demo averages a single 5-minute period; real series average several. `CURRENCY=MXN npm run demo` (or NGN, INR, KES, …) uses another currency. Each run writes its transaction hashes to `deployments/demo-<time>.json`.

**Contracts:**

```sh
cargo test                     # contract tests (Rust version pinned in rust-toolchain.toml)
npm ci && npm test             # tests for the shared client, the scripts and the app
stellar contract build         # WASM in target/wasm32v1-none/release/ (stellar CLI 30+)
npm run verify                 # check the shared mirror against mainnet Reflector (no keys)
```

**Our shared testnet deployment** (needs our keys; run from `scripts/` after `npm ci`):

```sh
RELAYER_SECRET=$(stellar keys show fx-relayer) KEEPER_SECRET=$(stellar keys show fx-keeper) npm run keep   # one pass of the hosted job
RELAYER_SECRET=$(stellar keys show fx-relayer) npm run relay        # keeps the shared mirror fresh, every minute
ISSUER_SECRET=$(stellar keys show fxdev) RELAYER_SECRET=$(stellar keys show fx-relayer) npm run e2e   # one full cover, ~30 min
```

## Layout

```text
contracts/cover           the cover contract (Soroban, Rust)
contracts/mirror-oracle   Reflector-compatible oracle that the relayer writes to (Soroban, Rust)
contracts/faucet          hands out test dollars (Soroban, Rust)
client/                   shared by the scripts and the app: RPC, contract types, pricing
web/                      the web app (React, Vite)
scripts/demo.mjs          the one-command demo (its own token, oracle and contract; no keys)
scripts/keep.mjs          one pass of the hosted job: relay prices, settle, keep cover on sale
scripts/relay.mjs         copies mainnet Reflector prices to the mirror
scripts/verify.mjs        checks every mirrored price against mainnet (no keys)
scripts/e2e.mjs           runs one complete cover on the shared deployment
deployments/              contract IDs, and evidence from end-to-end runs
```
