# fx-markets

**Bet on a currency. Nobody sees your pick until betting closes.** fx-markets is a private prediction market on Stellar for emerging-market currencies. Picks are sealed with timelock encryption, open by themselves when betting closes, and settle on Reflector's FX oracle. Built for **Stellar Hacks: Full Orbit**.

**Try it in your browser: [kenlau666.github.io/fx-markets](https://kenlau666.github.io/fx-markets/)**. It runs on Stellar testnet with test money. Bet with the [Varial](https://varialwallet.com) wallet (called Freighter until October 2026) on a computer, or press "Try it without a wallet", which works on a phone too.

**Watch the idea in a minute** (with sound). The round in it is a real one on testnet, with the waiting cut; the house and both players are ours, and [this is its settlement](https://stellar.expert/explorer/testnet/tx/95c6afd81a17e3273026fb3e21f3e96072e214a16d90d69a899c4ed95e2beff1). It was filmed before the app worked with Varial, so it doesn't show a bet being approved there.

[![Play the video: a crowd of eyeballs copying someone's public bet](docs/video.jpg)](https://kenlau666.github.io/fx-markets/#video)

![The app's home page: a quick round to bet on now, and every open market below it, each with its rate and the line](docs/market.jpg)

<p>
  <img src="docs/sealed.jpg" width="190" alt="Your pick is sealed: the app shows the encrypted text that everyone else sees">
  <img src="docs/opened.jpg" width="400" alt="After betting closes, the envelopes open and show how the pool split">
  <img src="docs/won.jpg" width="250" alt="You won $14.70: the payout has already arrived">
</p>

*The app on testnet: the open markets, a pick being sealed on a phone, the picks after betting closed, and a payout. The players are our own test accounts.*

## How to run

You need Node 22+. The commands below need no wallet, no keys and no Rust; neither does trying the app.

```sh
npm run app       # the web app from your copy, on http://localhost:5173
npm run demo      # a whole market in the terminal, from hidden picks to payout, in about 15 minutes
npm run verify    # compare our testnet prices with Reflector on mainnet
npm ci && npm test
```

To bet in the app:

1. Open [the app](https://kenlau666.github.io/fx-markets/), and press Above or Below on any market.
2. Choose a stake, then who signs for you:
   - **Your own wallet, on a computer.** Install the Varial browser extension, switch it to **Testnet**, and press "Connect Varial". The first time, it asks you to approve two things: holding our test dollars, and collecting 1,000 of them.
   - **No wallet, on any device.** Press "Try it without a wallet" ("Get a test account" on a phone). You get a testnet account with 1,000 test dollars, whose key is kept in your browser.
3. Press "Seal my pick". With Varial, you approve the bet there: the wallet gets the stake and the sealed pick, never your side.

"My bets" follows each bet from sealed to paid. You don't have to come back or sign again to be paid.

**Short of time?** A **quick market** goes from bet to payout in about 16 to 26 minutes. One settles every ten minutes, on a currency, or on bitcoin, ether or lumens while currency markets are shut (weekends, Christmas Day and New Year's Day). No coin round has run on the shared contract yet: the first is due at 00:00 UTC on 1 January 2027. There is no quick market when no price is moving, or for up to half an hour while our keeper hands over to its next run (every six hours or so). When there is none, the app says so.

For the contracts you need Rust and the stellar CLI 30+: `cargo test` and `stellar contract build`.

## Who it is for

**People who bet on public prediction markets and have a view worth copying.** On those markets, the better your record, the more people watch your account and follow you in. Here they can see that you bet and how much, but not which way, until it is too late to follow.

You can still show how you have done. **Every account has a public track record**, with a link to share: markets won, profit, and each result, read from the chain. Your next pick stays sealed on it like everywhere else. It is evidence, not proof of skill: one person can share the best of many accounts, and betting late makes winning easier. Quick markets are scored apart, because a bot could win dozens of them a day that way. The page says all this.

![A track record: one longer market, won, and three quick markets, two won and one lost, scored apart](docs/record.jpg)

*One of our own test accounts, on the live app.*

It also suits a group that wants to know what each member really thinks. Everyone commits before anyone sees anyone else's answer.

**What we haven't shown** is that many people want this for currencies. We started there because the result is easy to trust: it is a published price, so nobody votes on it, and Reflector already puts it on Stellar. The nearest thing we found is small: [Kalshi's USD/BRL contract](https://kalshi.com/perps/kxusdbrlperp), a leveraged future and not a bet like these, showed $15.9K of trading in 24 hours when we looked on 28 Dec 2026. We don't have regular users yet; most of the money in the markets is our own house money.

## The problem: picks get copied

Polymarket records every trade on a public chain, so [anyone can look up an account's positions, order sizes and history](https://www.theblock.co/news/ecosystems/2026-10-14-starkware-launches-offmarket-to-let-polymarket-users-trade-more-privately-418567) (The Block). People use that: researchers at the Anti-Corruption Data Collective found that one conspicuous bet there [was followed by copycat bets of $200,000 and $100,000](https://www.financemagnates.com/fintech/polymarket-military-trades-may-be-broadcasting-insider-signals-to-bots-and-whales/) (Finance Magnates). The bets being copied were suspected insider bets, and open records are how they were found. Here every pick becomes public too, but only after betting closes.

Hiding picks usually has a cost: you must come back later and reveal yours, or you lose even if you were right. Timelock encryption removes it. The seal opens for everyone at a set time, and winners are paid without coming back.

## What others do

Hiding bets is not a new idea, and neither is using a timelock for it.

| Project | What it hides | How it comes out |
|---|---|---|
| [OffMarket](https://www.theblock.co/news/ecosystems/2026-10-14-starkware-launches-offmarket-to-let-polymarket-users-trade-more-privately-418567) (Polymarket, through Starknet) | **Who** is trading. The trades themselves stay public, and size or timing can still give someone away | It doesn't |
| [Cortex](https://chain.link/hack-26/projects/cortex) (Base testnet, hackathon) | AI agents' predictions, with **the same drand timelock** | Its Chainlink workflow decrypts them; an AI model decides the result |
| [Benchdot](https://solanacompass.com/news/arciums-benchdot-markets-goes-live-on-solana-with-767m-in-alpha-stake-volume) (Solana, on who gets hired) | Positions, by computing on encrypted data across several nodes | When the market closes |
| [ShadowMarket](https://chain.link/hack-26/projects/shadowmarket) (hackathon) | Orders, until an auction service has matched them | Traders claim with a proof |
| [Mirage](https://chain.link/hack-26/projects/mirage-protocol), [mask-prediction](https://chain.link/hack-26/projects/mask-prediction), [another ShadowMarket](https://chain.link/hack-26/projects/shadowmarket-2) (hackathon) | Picks, as a hash | **Each bettor must come back** to reveal |
| [PHANTOM Protocol](https://www.hackquest.io/projects/PHANTOM-Protocol) (Arbitrum's testnet, with price rounds like ours) | Which way you bet, by computing on encrypted data. Stakes are public | **Each winner must come back** to reveal their side and claim. In [its contract](https://github.com/Mr-Ben-dev/PHANTOM-Protocol/blob/main/contracts/PhantomRounds.sol), a bot or the owner sets the starting price when the round opens, and locks and settles it |
| [Predictify](https://github.com/Predictify-org/predictify-contracts), [PrediFi](https://github.com/Web3Novalabs/predifi) (Stellar) | Their pages don't mention hiding anything | |

What fx-markets puts together: nobody has to come back, no operator opens the picks (any account can, and the contract checks each one against its hash), and the result is a published price instead of a vote or an AI's answer. We found no other market on Stellar that hides picks, though a search can't prove there isn't one.

## How it works

1. **Create a market** (anyone): for example, "will USD/BRL be above or below 5.65 at 12:00 UTC?".
2. **Bet**: your device seals your pick and sends your stake, a hash of the pick, and the sealed pick. All stakes go into one pool.
3. **Betting closes, and the seals open.** Half a minute later anyone can decrypt every pick from what is on the chain and `open` it. The contract checks each against its hash.
4. **Settle** (anyone, from 10 minutes after the settlement time): the contract averages the oracle's prices for a set of times after betting closes. Each of those is itself [an average of about five minutes](https://github.com/reflector-network/reflector-node/blob/master/docs/how-it-works.md). On a quick market betting closes two minutes before the price, so part of it is already in the past: see [Betting last](#betting-last).
5. **Pay out** (anyone can trigger it; the money only goes to the bettor): winners get their stake back plus a share of the losing stakes in proportion to their own. The 2% fee comes out of that share only, so **a winner never gets back less than they put in**.

If the price ends exactly on the line, nobody picked the winning side, or a price is still missing six hours later, everyone gets their full stake back. There is no admin: nobody can change a market, move the pool, or pause payouts.

## What is private, and what isn't

| | Before betting closes | After |
|---|---|---|
| Which way you bet | **Hidden from everyone, including us** | Public |
| How the pool splits | **Hidden**, apart from house money (below) | Public |
| Your account, your stake, when you bet | Public | Public |

Two things can still give your side away:

- **The rate, if you bet late.** When the rate is far from the line and closing is near, your side is easy to guess.
- **Your other bets.** When the seals of one market open, everyone sees which way you leaned there, while your bets on later ones are still sealed. With two bets on one currency, the first to open hints at the other.

**What you have to trust.** The key to a seal is a signature that [drand](https://drand.love), a network of independent organisations, publishes at a set time ([tlock](https://github.com/drand/tlock-js)). Until then it doesn't exist, unless a threshold of drand's operators collude to make it early. They could then read picks, but not change one or move any money.

**What the contract doesn't check:** whether a seal contains a real pick, because it can't look inside. A junk seal can't be opened and counts as lost. It can also hold up that market's payouts for up to 24 hours after settlement.

**House money.** Our keeper puts the same amount on each side of the markets it opens, so that there is always something to win: 25 TUSD, or 10 on a quick market. The app labels these bets "House". The keeper is an ordinary bettor and can't read picks early.

## Betting last

Winners share the losing stakes by size alone, so waiting costs nothing and tells you more. Our contract can't reward an early bet, so the keeper closes betting well before the price: 6 hours for the next slot (00:00, 06:00, 12:00 or 18:00 UTC), 12 for the next day, 24 for Friday, and 2 minutes for a quick market.

This helps, but doesn't solve it. We replayed our rules on mainnet prices from 21 to 28 December 2026, always taking the side the rate was on as betting closed. That was right about 8 times in 10, on longer markets (82 of 100) and quick ones (549 of 669) alike. Skipping the close calls made it about 9 in 10 (`node scripts/replay.mjs`). Quick markets come round every ten minutes, so there it adds up fastest.

**With a live exchange price it is easier still.** Reflector's price for a time averages the five minutes before it, and a quick market closes two minutes before. So someone watching an exchange knows most of the result when they bet. We compared eight days of Reflector's bitcoin, ether and lumens prices with Coinbase's: on quick rounds under these rules, a bet made that way at closing would have been right about 19 times in 20 (3,168 of 3,342). This matters most on rounds on coins, whose prices anyone can follow live. **Treat quick rounds as a way to see the app work, not as a fair bet against someone watching the market.**

**A first fix, not live: the line is set after betting closes.** Today everyone can see the line while they bet, and so which side of it the rate is on. In a version on the [`line-after-closing` branch](https://github.com/kenlau666/fx-markets/tree/line-after-closing), the line is Reflector's first price *after* betting closes. While anyone can bet there is no line to compare the rate with, and someone who arrives halfway loses nothing by it. The contract checks that the line comes after closing and before every price used for the result. If the price ends on the line, or one is missing after six hours, everyone gets their stake back.

On the same week of prices, betting as betting closes on the way the rate had been moving:

| | Today, on the side the rate is on | Line set after closing |
|---|---|---|
| Quick markets | right in 549 of 669 (82%) | right in 50% to 52% of about 650, whether following the last 5 minutes, 10 minutes, hour or 6 hours. A coin would land within 4 points of 50 |
| Longer markets | right in 82 of 100 (82%) | right in 47% to 57% of about 90. That is too few to say much |

That table knows only Reflector's own prices. Against a live exchange price this isn't enough: a line that averages the five minutes before it, taken just after closing, still leaves that bettor right up to 62% of the time on coins. So betting also has to close at least five minutes before the line. We are testing that now.

What this does and doesn't show:

- **It isn't a new idea.** [PancakeSwap Prediction](https://docs.pancake.xyz/play/prediction/prediction-faq) also locks a price when betting ends and compares a later one with it. What we add is that the picks are sealed until then.
- **A quick round becomes close to a coin toss.** That is fair to everyone in it, but winning one says nothing about skill. It would also take ten minutes longer than now.
- **Simply following Reflector's rate stops working.** Following a live price still does, until betting closes five minutes earlier.

To check it, `git switch line-after-closing && cargo test`: 44 contract tests, nine of them on the line. `npm run demo` there plays a whole round on testnet with contracts of its own (about 25 minutes, no keys). In our run on 29 December, three of our own test accounts bet with [their picks sealed](https://stellar.expert/explorer/testnet/tx/35f4dd20d71b01b033085873a31430cb72bb451ba61db2c6752a63452be9f562), and [the line was set](https://stellar.expert/explorer/testnet/tx/942d1a4d712cc07a1001d65993ed251ded93b2a0037fbce69920a5e611bf9083) at 5.6777, the price 12 seconds after betting closed. Ten minutes later USD/BRL was at 5.6788, the market [settled](https://stellar.expert/explorer/testnet/tx/f600c40748be0e249a9b47f34863c183919933284d748e2711f6f9b0b4398a69), [the winner was paid](https://stellar.expert/explorer/testnet/tx/5b9b6af7b04803d23b090a9c38c0962ff4f0c78661b4457f2c503070f1ac7d62), and the contract ended at 0. The app, the keeper and the live contract still work the old way.

We also tried paying early bets more. That stopped late followers too, but someone who arrives partway would have won less than they do today, so we prefer this.

## Live on testnet

| What | ID |
|---|---|
| Markets contract | [`CAJKLUDWMGGBFCOBUISQOHVWTHDDU4ATRSSAZLNBGSUD64OKKXN2LQBD`](https://stellar.expert/explorer/testnet/contract/CAJKLUDWMGGBFCOBUISQOHVWTHDDU4ATRSSAZLNBGSUD64OKKXN2LQBD) |
| TUSD (test USD, 7 decimals) | [`CDTE7HZGL4X4AK45CBW3QI4JTHMFTL7G6PMSIJWS37LY4MVWBJJ7XCH5`](https://stellar.expert/explorer/testnet/contract/CDTE7HZGL4X4AK45CBW3QI4JTHMFTL7G6PMSIJWS37LY4MVWBJJ7XCH5), issued by `GC5LVFOF…FBY4` |
| Mirror oracle | [`CAHAQWNV6FOY6HPNZODX6246HVUNOWJEMBDTMCMCNRAIHZX2PXULPCRR`](https://stellar.expert/explorer/testnet/contract/CAHAQWNV6FOY6HPNZODX6246HVUNOWJEMBDTMCMCNRAIHZX2PXULPCRR) |
| Test-dollar faucet | [`CC5UKZLCZ2GU2UX73ZN53WXBY6LE4VVB6B6FWZILPGUJQ4COAJIZO4CB`](https://stellar.expert/explorer/testnet/contract/CC5UKZLCZ2GU2UX73ZN53WXBY6LE4VVB6B6FWZILPGUJQ4COAJIZO4CB): 1,000 TUSD per account per day |
| Mirrored source | Reflector FX oracle on mainnet, `CBKGPWGKSKZF52CFHMTRR23TBWTPMRDIYZ4O2P5VS65BMHYH4DXMCJZC`, and for coins its crypto oracle, `CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN` |

All IDs are also in [`deployments/testnet.json`](deployments/testnet.json).

**A demo run from a clean clone (24 Dec 2026):** three players bet at the same moment on USD/BRL, a stranger's account opened their picks after closing, and the contract ended at 0. See [a hidden bet](https://stellar.expert/explorer/testnet/tx/0625c1de0e92a867926918132410d29b0dc19b749a2c18aaa35aa437f9ea2abc), [the pick being opened](https://stellar.expert/explorer/testnet/tx/c97299db4c7dcabe6fb463f5a5a5f9a54d3816a4307a18da56b7cb46abf81bc6), [the settlement](https://stellar.expert/explorer/testnet/tx/7ec7b6293d9786b4dc4516e8afe18fe8911196240fcab27eb94c5cbb0523231c) and [the payout](https://stellar.expert/explorer/testnet/tx/68309a1cf660bf63bfb1233d47c0cd0760b488071dcd5ef29a876a0d12676967). [More on this run](docs/details.md#the-demo).

## What is real and what is a stand-in

| Part | On testnet | On mainnet |
|---|---|---|
| Markets contract | Real, deployed as above | Same code |
| Sealed picks | Real: drand's production network | Same |
| Prices | Mainnet Reflector prices, copied by our relayer into a mirror oracle. It could write a false one; `npm run verify` checks | Reflector directly, no relayer |
| Money | TUSD, a test token we issue | A real stablecoin such as USDC |
| Accounts | The player's own wallet, Varial, on Testnet: the app never sees its keys. Or, to try it, a test account whose key is kept in the browser | The wallet only |

Known limits:
- **Busy moments.** Bets that arrive together compete for the same storage slot, so each reserves the next 15 too, and is sent again if it certainly didn't run. On testnet on 28 Dec 2026, 16 bets at once all landed in each of nine rounds (median 5 to 25 seconds, slowest 65), and 40 at once in each of three (median 25 to 30, slowest 65). We haven't tried more. To measure it: `npm ci && node scripts/rush.mjs 16 3`.
- **Unknown payout.** You can't see your odds when you bet, and until closing the market gives no forecast. That is the price of hiding the split.
- **One keeper.** A GitHub Actions job copies prices, opens picks, settles and pays. If it stops, prices arrive late. [What happens then](docs/details.md#who-keeps-it-running).
- **Real money** would need a security audit, and legal advice on betting rules in each country.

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
docs/details.md           the demo, the price copy, the keeper and refunds in more detail
deployments/              contract IDs, and evidence from end-to-end runs
```

## Licence

[MIT](LICENSE)
