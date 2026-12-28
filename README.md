# fx-markets

**Bet on a currency. Nobody sees your pick until betting closes.** fx-markets is a private prediction market on Stellar for emerging-market currencies. Picks are sealed with timelock encryption, open by themselves when betting closes, and settle on Reflector's FX oracle. Built for **Stellar Hacks: Full Orbit**.

![A quick market on USD/MXN: the line, the last day of rates, and a bet to place](docs/market.jpg)

<p>
  <img src="docs/sealed.jpg" width="190" alt="Your pick is sealed: the app shows the encrypted text that everyone else sees">
  <img src="docs/opened.jpg" width="400" alt="After betting closes, the envelopes open and show how the pool split">
  <img src="docs/won.jpg" width="250" alt="You won $4.90: the payout has already arrived">
</p>

*The app on testnet: a market, a pick being sealed on a phone, the picks after betting closed, and a payout.*

**Try it in your browser: [kenlau666.github.io/fx-markets](https://kenlau666.github.io/fx-markets/)**. It runs on Stellar testnet with test money, and needs no wallet or sign-up.

Or run it yourself (Node 22+, no keys):

```sh
npm run app     # the same web app, from your copy
npm run demo    # a whole market in the terminal, from hidden picks to payout, in about 15 minutes
```

In the app, the **quick market** takes you from bet to payout in about 16 to 26 minutes, on weekdays while our keeper is running.

## Who it is for

**People who bet on public prediction markets and have a view worth copying.** On those markets, the better your record, the more people watch your account and follow you in. Here they can see that you bet and how much, but not which way, until it is too late to follow.

It also suits a group that wants to know what each member really thinks. Everyone commits before anyone sees anyone else's answer, so the split at the end isn't an echo of the first big bet.

**What we haven't shown** is that many people want this for currencies. We started there because the result is easy to trust, not because we found demand: it is a published price, so nobody votes on it or argues about it, and Reflector already puts it on Stellar. The nearest thing we found is small: [Kalshi's USD/BRL contract](https://kalshi.com/perps/kxusdbrlperp), a leveraged future and not a bet like these, showed $15.9K of trading in 24 hours when we looked on 28 Dec 2026. We don't have regular users yet; most of the money in the markets is our own house money.

## The problem: picks get copied

Polymarket records every trade on a public chain, so [anyone can look up an account's positions, order sizes and history](https://www.theblock.co/news/ecosystems/2026-10-14-starkware-launches-offmarket-to-let-polymarket-users-trade-more-privately-418567) (The Block). People use that. Researchers at the Anti-Corruption Data Collective found that some conspicuous bets there appeared to set off others: [one was followed by copycat bets of $200,000 and $100,000](https://www.financemagnates.com/fintech/polymarket-military-trades-may-be-broadcasting-insider-signals-to-bots-and-whales/) from a bot and a large trader (Finance Magnates).

That case also shows the other side: the bets being copied were suspected insider bets, and open records are how they were found. Here every pick becomes public too, but only after betting closes.

Hiding picks usually has a cost: you must come back later and reveal yours, or you lose even if you were right. Timelock encryption removes it. The seal opens for everyone at a set time, so anyone can open every pick, and winners are paid without coming back.

## What others do

Hiding bets is not a new idea, and neither is using a timelock for it.

| Project | What it hides | How it comes out |
|---|---|---|
| [OffMarket](https://www.theblock.co/news/ecosystems/2026-10-14-starkware-launches-offmarket-to-let-polymarket-users-trade-more-privately-418567) (Polymarket, through Starknet) | **Who** is trading. The trades themselves stay public, and size or timing can still give someone away | It doesn't |
| [Cortex](https://chain.link/hack-26/projects/cortex) (Base testnet, hackathon) | AI agents' predictions, with **the same drand timelock** | Its Chainlink workflow decrypts them; an AI model decides the result |
| [Benchdot](https://solanacompass.com/news/arciums-benchdot-markets-goes-live-on-solana-with-767m-in-alpha-stake-volume) (Solana, on who gets hired) | Positions, by computing on encrypted data across several nodes | When the market closes |
| [ShadowMarket](https://chain.link/hack-26/projects/shadowmarket) (hackathon) | Orders, until an auction service has matched them | Traders claim with a proof |
| [Mirage](https://chain.link/hack-26/projects/mirage-protocol), [mask-prediction](https://chain.link/hack-26/projects/mask-prediction), [another ShadowMarket](https://chain.link/hack-26/projects/shadowmarket-2) (hackathon) | Picks, as a hash | **Each bettor must come back** to reveal |
| [Predictify](https://github.com/Predictify-org/predictify-contracts), [PrediFi](https://github.com/Web3Novalabs/predifi) (Stellar) | Their pages don't mention hiding anything | |

What fx-markets puts together: nobody has to come back, no operator opens the picks (any account can, and the contract checks each one against its hash), and the result is a published price instead of a vote or an AI's answer. We found no other market on Stellar that hides picks, though a search can't prove there isn't one.

## How it works

1. **Create a market** (anyone): a currency, a strike, a closing time and a settlement time. For example, "will USD/BRL be above or below 5.65 at 12:00 UTC?".
2. **Bet**: your device seals your pick and sends three things: your stake, a hash of the pick, and the sealed pick. All stakes go into one pool in the contract.
3. **Betting closes, and the seals open.** Half a minute later anyone can decrypt every pick from what is on the chain and `open` it. The contract checks each one against its hash, so nobody can open a pick as something else.
4. **Settle** (anyone, from 10 minutes after the settlement time, once the prices are there): the contract averages the oracle's prices over a window ending at the settlement time. Betting must close before that window starts.
5. **Pay out** (anyone can trigger it; the money only goes to the bettor): winners get their stake back plus a share of the losing stakes in proportion to their own stake. The 2% fee comes out of that share only, so **a winner never gets back less than they put in**.

There is no admin. Nobody can change a market, move the pool, or pause payouts. The token, oracle, minimum stake and fee (5% at most) are fixed at deployment.

**When everyone gets their full stake back:** the average equals the strike, nobody picked the winning side, or the oracle still lacks a price the market needs six hours after settlement time. Our markets average six prices and need all six. If one never arrives, that market is refunded, even though the other five may point clearly one way. We prefer that to letting someone settle early on the part of the window that suits them. (Markets opened before we made this change still accept three; a market's terms can't be altered.)

## What is private, and what isn't

| | Before betting closes | After |
|---|---|---|
| Which way you bet | **Hidden from everyone, including us** | Public |
| How the pool splits | **Hidden**, apart from house money (below) | Public |
| Your account, your stake, when you bet | Public | Public |

Two things can still give your side away:

- **The rate, if you bet late.** When the rate is far from the line and closing is near, your side is easy to guess. Bet early.
- **Your other bets.** Several markets run on one currency at a time. When the first one's seals open, everyone sees which way you leaned there, while your bets on the later ones are still sealed. Use separate accounts if that matters to you.

**How the seal works.** The seal uses [drand](https://drand.love), a network of independent organisations that publishes one signature every three seconds. That signature is the decryption key for anything sealed to its moment ([tlock](https://github.com/drand/tlock-js)), so until then the key doesn't exist.

**What you have to trust:** that a threshold of drand's operators don't collude to make a future signature early. If they did, they could read picks before betting closes. They could not change a pick or move any money.

**What the contract doesn't check:** whether a seal contains a real pick, because it can't look inside. If someone seals junk, their bet can't be opened and counts as lost. It can also hold up that market's payouts for up to 24 hours after settlement.

**House money.** So that there is always something to win, our keeper puts the same amount on each side of the markets it opens: 25 TUSD, or 10 on a quick market. The app labels these bets "House". The keeper is an ordinary bettor and can't read picks early.

## Betting last

Winners share the losing stakes by size alone, so waiting costs nothing and tells you more. Our contract can't reward an early bet, so the keeper closes betting well before the price instead:

| Market | Settles | Betting closes |
|---|---|---|
| Next slot | 00:00, 06:00, 12:00 or 18:00 UTC | 6 hours before |
| Next day | 12:00 UTC | 12 hours before |
| Friday | 12:00 UTC | 24 hours before |
| Quick | every 10 minutes | 2 minutes before |

This helps, but doesn't solve it. If rates move at random, someone who bets at closing time on whichever side the rate is on would be right roughly 8 times in 10, by our estimate. It was about 9 in 10 when betting closed an hour before. The quick market is there to show the whole thing in one sitting, and favours latecomers more.

## How to run

**The web app.** You need Node 22+; no wallet and no keys. It opens on <http://localhost:5173>, and like the [hosted one](https://kenlau666.github.io/fx-markets/) it talks straight to Stellar testnet and drand, with no server of ours in between:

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
RELAYER_SECRET=$(stellar keys show fx-relayer) KEEPER_SECRET=$(stellar keys show fx-keeper) npm run keep   # one pass of the hosted job; only while it is not running
RELAYER_SECRET=$(stellar keys show fx-relayer) npm run relay        # keeps the shared mirror fresh, every minute
```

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
- **Busy moments.** Every bet names its storage slot in advance, so bets that arrive together collide. Each one now reserves the next 15 slots too, and the client sends again whatever certainly didn't run. On testnet on 28 Dec 2026, 16 bets sent at the same moment all landed in each of nine rounds (median 5 to 25 seconds, slowest 65), and 40 at once all landed in each of three (median 25 to 30 seconds, slowest 65). We haven't tried more. To measure it yourself: `npm ci && node scripts/rush.mjs 16 3`.
- **Unknown payout.** You can't see your odds when you bet, and until closing the market gives no forecast. That is the price of hiding the split. Afterwards the app shows how it split without house money, if at least two others bet.
- **Real money** would need a security audit, and legal advice on betting rules in each country.

## Why a mirror oracle

Reflector's FX feed on **testnet** barely moves (a few changes a day), while the **mainnet** feed updates every 5 minutes. To settle on real prices, a relayer copies mainnet Reflector prices into `contracts/mirror-oracle` on testnet.

**What you have to trust, and how to check it:** only the relayer key can write prices, so it could write a false one. Each price keeps its mainnet timestamp, so anyone can compare the mirror with mainnet while mainnet still holds that history (about 24 hours):

```sh
npm run verify
```

`verify` needs no keys. It exits 0 if every mirrored price matches mainnet, 1 on any mismatch, and 2 if nothing could be compared (the relayer hasn't run in the last day). The mirror is only fresh while the relayer runs.

The mirror's read functions match Reflector v7 (`lastprice`, `price`, `prices`, `decimals`, `resolution`, `assets`, `last_timestamp`), so the markets contract points at the real Reflector oracle on mainnet without code changes.

## Who keeps it running

A GitHub Actions job, [`keep.yml`](.github/workflows/keep.yml), copies prices, opens sealed picks, settles markets, pays winners and opens new markets. It makes a pass about once a minute for most of the six hours a job may last, and then starts the next run. If that fails, GitHub's schedule starts one.

A gap is still possible, and then:
- **Prices reach testnet late.** The app says so. Nobody can settle until every price a market needs is there, because only our relayer can write them. The next pass fetches what is missing from mainnet's 24-hour history, so the result is the same, only later.
- **After six hours without them, stakes go back.** Anyone can then settle the market as a refund.
- **Everything else can be done by anyone.** The app has buttons to record the open picks and to settle.

## Layout

```text
contracts/markets         the private markets contract (Soroban, Rust)
contracts/mirror-oracle   Reflector-compatible oracle that the relayer writes to (Soroban, Rust)
contracts/faucet          hands out test dollars (Soroban, Rust)
client/                   shared by the scripts and the app: sealing, RPC, contract types, payouts
web/                      the web app (React, Vite)
scripts/demo.mjs          the one-command demo (its own token, oracle and contract; no keys)
scripts/rush.mjs          how many bets land when many arrive at once (its own contracts; no keys)
scripts/keep.mjs          the hosted job; keeper.mjs decides what to do, targets.mjs when markets run
scripts/relay.mjs         copies mainnet Reflector prices to the mirror
scripts/verify.mjs        checks every mirrored price against mainnet (no keys)
.github/workflows/        tests, the keeper, and publishing the app to GitHub Pages
deployments/              contract IDs, and evidence from end-to-end runs
```

## Licence

[MIT](LICENSE)
