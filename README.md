# fx-markets (working name)

**Bet on a currency. Nobody sees your pick until betting closes.** fx-markets is a private prediction market on Stellar for emerging-market currencies. Picks are sealed with timelock encryption, open by themselves when betting closes, and settle on Reflector's FX oracle. Built for **Stellar Hacks: Full Orbit**.

**Try it:** `npm run app` opens the web app on live testnet data, and `npm run demo` runs a whole market from hidden picks to payout. Neither needs keys or a wallet.

## Why hide the pick

On on-chain prediction markets such as Polymarket, anyone can see which way a wallet bet. People follow the biggest wallets, bots copy them, and one large bet can move the crowd. Here the chain shows who bet and how much, but not which way, so you have to make up your own mind.

Hiding picks usually has a cost: you must come back later and reveal yours, or you lose even if you were right. Timelock encryption removes it. The seal opens for everyone at a set time, so anyone can open every pick, and winners are paid without coming back.

We picked currencies because the result can't be voted on or argued about: it's a price, it's published every five minutes, and Reflector already puts it on Stellar for the real, naira, peso, rupee and more.

## How it works

1. **Create a market** (anyone): a currency, a strike, a closing time and a settlement time. For example, "will USD/BRL be above or below 5.65 at 12:00 UTC?".
2. **Bet**: your device seals your pick and sends three things: your stake, a hash of the pick, and the sealed pick. All stakes go into one pool in the contract.
3. **Betting closes, and the seals open.** Half a minute later anyone can decrypt every pick from what is on the chain and `open` it. The contract checks each one against its hash, so nobody can open a pick as something else.
4. **Settle** (anyone, 10 minutes after the settlement time): the contract averages the oracle's prices over a window ending at the settlement time. Betting must close before that window starts.
5. **Pay out** (anyone can trigger it; the money only goes to the bettor): winners get their stake back plus a share of the losing stakes in proportion to their own stake. The 2% fee comes out of that share only, so **a winner never gets back less than they put in**.

Everyone gets their full stake back if the average equals the strike, nobody picked the winning side, or the oracle still lacks data six hours after settlement time.

There is no admin. Nobody can change a market, move the pool, or pause payouts. The token, oracle, minimum stake and fee (5% at most) are fixed at deployment.

## What is private, and what isn't

| | Before betting closes | After |
|---|---|---|
| Which way you bet | **Hidden from everyone, including us** | Public |
| How the pool splits | **Hidden**, apart from house money (below) | Public |
| Your account, your stake, when you bet | Public | Public |

**How the seal works.** The seal uses [drand](https://drand.love), a network of independent organisations that publishes one signature every three seconds. That signature is the decryption key for anything sealed to its moment ([tlock](https://github.com/drand/tlock-js)), so until then the key doesn't exist.

**What you have to trust:** that a threshold of drand's operators don't collude to make a future signature early. If they did, they could read picks before betting closes. They could not change a pick or move any money.

**What the contract doesn't check:** whether a seal contains a real pick, because it can't look inside. If someone seals junk, their bet can't be opened and counts as lost. It can also hold up that market's payouts for up to 24 hours after settlement.

**House money.** So that there is always something to win, our keeper puts 25 TUSD on each side of the markets it opens. The app labels these bets "House". The keeper is an ordinary bettor and can't read picks early.

## Live on testnet

| What | ID |
|---|---|
| Markets contract | [`CAJKLUDWMGGBFCOBUISQOHVWTHDDU4ATRSSAZLNBGSUD64OKKXN2LQBD`](https://stellar.expert/explorer/testnet/contract/CAJKLUDWMGGBFCOBUISQOHVWTHDDU4ATRSSAZLNBGSUD64OKKXN2LQBD) |
| TUSD (test USD, 7 decimals) | [`CDTE7HZGL4X4AK45CBW3QI4JTHMFTL7G6PMSIJWS37LY4MVWBJJ7XCH5`](https://stellar.expert/explorer/testnet/contract/CDTE7HZGL4X4AK45CBW3QI4JTHMFTL7G6PMSIJWS37LY4MVWBJJ7XCH5), issued by `GC5LVFOF…FBY4` |
| Mirror oracle | [`CAHAQWNV6FOY6HPNZODX6246HVUNOWJEMBDTMCMCNRAIHZX2PXULPCRR`](https://stellar.expert/explorer/testnet/contract/CAHAQWNV6FOY6HPNZODX6246HVUNOWJEMBDTMCMCNRAIHZX2PXULPCRR) |
| Test-dollar faucet | [`CC5UKZLCZ2GU2UX73ZN53WXBY6LE4VVB6B6FWZILPGUJQ4COAJIZO4CB`](https://stellar.expert/explorer/testnet/contract/CC5UKZLCZ2GU2UX73ZN53WXBY6LE4VVB6B6FWZILPGUJQ4COAJIZO4CB): 1,000 TUSD per account per day |
| Mirrored source | Reflector FX oracle on mainnet, `CBKGPWGKSKZF52CFHMTRR23TBWTPMRDIYZ4O2P5VS65BMHYH4DXMCJZC` |

All IDs are also in [`deployments/testnet.json`](deployments/testnet.json).

**The one-command demo, run from a clean clone with no keys (24 Dec 2026).** Three players bet at the same moment on whether USD/BRL would be below or above 5.6516: Ana 10 TUSD, Ben 40, Caro 30. While betting was open, drand was asked for the key to their picks and it didn't exist yet. After closing, a stranger's account opened all three picks from the chain. Mainnet Reflector's price for the settlement time was 5.6510, so "below" won. Ana was paid 19.80 and Caro 59.40, both triggered by the stranger, the fee was 0.80, and the contract ended at 0. See [Ana's hidden bet](https://stellar.expert/explorer/testnet/tx/0625c1de0e92a867926918132410d29b0dc19b749a2c18aaa35aa437f9ea2abc), [her pick being opened](https://stellar.expert/explorer/testnet/tx/c97299db4c7dcabe6fb463f5a5a5f9a54d3816a4307a18da56b7cb46abf81bc6), [the settlement](https://stellar.expert/explorer/testnet/tx/7ec7b6293d9786b4dc4516e8afe18fe8911196240fcab27eb94c5cbb0523231c) and [her payout](https://stellar.expert/explorer/testnet/tx/68309a1cf660bf63bfb1233d47c0cd0760b488071dcd5ef29a876a0d12676967). All hashes are in [`deployments/demo-2026-12-24T0542.json`](deployments/demo-2026-12-24T0542.json).

**On the shared contract:** the hosted job's script opened both picks of market #16, [settled it](https://stellar.expert/explorer/testnet/tx/3734a45199497b763834f7178a7bcf7364c61c40ff1aab87d12e347d49123644) and paid the winner, with nobody else involved.

Two earlier versions are retired and listed there too: a market where winners had to come back and reveal (18 Dec), and a currency-cover product (23 Dec). Their evidence files are still in `deployments/`.

## What is real and what is a stand-in

| Part | On testnet | On mainnet |
|---|---|---|
| Markets contract | Real, deployed as above | Same code |
| Sealed picks | Real: drand's production network | Same |
| Prices | Mainnet Reflector prices, copied by our relayer into a mirror oracle | Reflector directly, no relayer |
| Money | TUSD, a test token we issue | A real stablecoin such as USDC |
| Accounts | A throwaway account the app keeps in your browser | A wallet; not built yet |

Known limits:
- **Busy moments.** One market takes about one new bet per ledger (roughly five seconds), because each bet names its storage slot in advance. When several land together, the client prepares the rest again and resends them.
- **Unknown payout.** You can't see your odds when you bet. That is the price of hiding the split.
- **Real money** would need a security audit, and legal advice on betting rules in each country.

## Why a mirror oracle

Reflector's FX feed on **testnet** barely moves (a few changes a day), while the **mainnet** feed updates every 5 minutes. To settle on real prices, a relayer copies mainnet Reflector prices into `contracts/mirror-oracle` on testnet.

**What you have to trust, and how to check it:** only the relayer key can write prices, so it could write a false one. Each price keeps its mainnet timestamp, so anyone can compare the mirror with mainnet while mainnet still holds that history (about 24 hours):

```sh
npm run verify
```

`verify` needs no keys. It exits 0 if every mirrored price matches mainnet, 1 on any mismatch, and 2 if nothing could be compared (the relayer hasn't run in the last day). The mirror is only fresh while the relayer runs.

The relayer is a scheduled GitHub Actions job, [`keep.yml`](.github/workflows/keep.yml), meant to run every ten minutes. GitHub sometimes starts scheduled jobs late. That delays the rate the app shows, but not what a market settles on: each pass also fetches any older price an unsettled market still needs, from mainnet's 24-hour history. The same job opens sealed picks, settles markets, pays winners and opens new markets.

The mirror's read functions match Reflector v7 (`lastprice`, `price`, `prices`, `decimals`, `resolution`, `assets`, `last_timestamp`), so the markets contract points at the real Reflector oracle on mainnet without code changes.

## How to run

**The web app.** You need Node 22+; no wallet and no keys. It opens on <http://localhost:5173> and talks straight to Stellar testnet and drand, with no server of ours in between:

```sh
npm run app
```

"Create a test account" makes a testnet account in your browser with 1,000 test dollars. Then pick a market, choose above or below, and bet. "My bets" shows each one from sealed to paid.

**The whole story in one command.** Also only Node 22+; no keys, no Rust, no Stellar CLI:

```sh
npm run demo
```

It takes about 15 minutes, because it settles on a real price that doesn't exist yet when it starts. It:

1. creates six throwaway testnet accounts, a test token, and its own copies of the oracle and markets contracts, from the same WASM as the shared deployment;
2. copies today's USD/BRL rate from Reflector on Stellar mainnet and opens a market on it;
3. has three players bet on hidden picks at the same time;
4. tries to decrypt the picks before betting closes, and checks that it can't;
5. after closing, has a stranger's account open all three picks using only what is on the chain;
6. settles, checks the price matches mainnet Reflector, pays the winners without their help, and checks every balance to the last unit.

To keep it short, the demo averages a single 5-minute period; the shared markets average six. `CURRENCY=MXN npm run demo` (or NGN, INR, KES, …) uses another currency. Each run writes its transaction hashes to `deployments/demo-<time>.json`.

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
```

## Layout

```text
contracts/markets         the private markets contract (Soroban, Rust)
contracts/mirror-oracle   Reflector-compatible oracle that the relayer writes to (Soroban, Rust)
contracts/faucet          hands out test dollars (Soroban, Rust)
client/                   shared by the scripts and the app: sealing, RPC, contract types, payouts
web/                      the web app (React, Vite)
scripts/demo.mjs          the one-command demo (its own token, oracle and contract; no keys)
scripts/keep.mjs          one pass of the hosted job: prices, opening, settling, paying, new markets
scripts/relay.mjs         copies mainnet Reflector prices to the mirror
scripts/verify.mjs        checks every mirrored price against mainnet (no keys)
deployments/              contract IDs, and evidence from end-to-end runs
```
