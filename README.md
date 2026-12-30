# fx-markets

> **This is the `live-price` branch: the next version of fx-markets, not live yet.** The text below describes it. The [live app](https://kenlau666.github.io/fx-markets/) is built from [`main`](https://github.com/kenlau666/fx-markets/tree/main), and works as described there: bets are above or below a line that is known from the start.
>
> - **What changes:** a round starts from a price that comes out after betting closes, with a gap of five minutes. [Why five minutes, and what that does and doesn't show](#betting-last).
> - **To try it:** `npm run demo` deploys this version for itself on testnet and plays a whole round (about 20 minutes, no keys). `cargo test` runs the contract's tests.
> - The addresses under [Live on testnet](#live-on-testnet) are the live version's, and the pictures and the video show it too. The workflows that publish the app and run the keeper are removed here.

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
npm run demo      # a whole market in the terminal, from hidden picks to payout, in about 20 minutes
npm run verify    # compare our testnet prices with Reflector on mainnet
npm ci && npm test
```

To bet in the app:

1. Open [the app](https://kenlau666.github.io/fx-markets/), and press Up or Down on any market.
2. Choose a stake, then who signs for you:
   - **Your own wallet, on a computer.** Install the Varial browser extension, switch it to **Testnet**, and press "Connect Varial". The first time, it asks you to approve two things: holding our test dollars, and collecting 1,000 of them.
   - **No wallet, on any device.** Press "Try it without a wallet" ("Get a test account" on a phone). You get a testnet account with 1,000 test dollars, whose key is kept in your browser.
3. Press "Seal my pick". With Varial, you approve the bet there: the wallet gets the stake and the sealed pick, never your side.

"My bets" follows each bet from sealed to paid. You don't have to come back or sign again to be paid.

**Short of time?** A **quick round** goes from bet to payout in about 20 to 30 minutes: up to 13 while betting is open, five between closing and the start, ten for the round, and a minute or two to be paid. One ends every ten minutes, on a currency, or on bitcoin, ether or lumens while currency markets are shut (weekends, Christmas Day and New Year's Day). There is none when no price is moving, or for up to half an hour while our keeper hands over to its next run (every six hours or so). The app says so.

For the contracts you need Rust and the stellar CLI 30+: `cargo test` and `stellar contract build`.

## Who it is for

**People who bet on public prediction markets and have a view worth copying.** On those markets, the better your record, the more people watch your account and follow you in. Here they can see that you bet and how much, but not which way, until it is too late to follow.

You can still show how you have done. **Every account has a public track record**, with a link to share: markets won, profit, and each result, read from the chain. Your next pick stays sealed on it like everywhere else. It is evidence, not proof of skill: one person can share the best of many accounts. Quick rounds are scored apart, because each is close to a coin toss. The page says all this.

![A track record: one longer market, won, and three quick markets, two won and one lost, scored apart](docs/record.jpg)

*One of our own test accounts, on the first version of the app.*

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

1. **Create a market** (anyone): for example, "will USD/BRL go up or down from 12:00 to 18:00 UTC?".
2. **Bet**: your device seals your pick and sends your stake, a hash of the pick, and the sealed pick. All stakes go into one pool.
3. **Betting closes, and the seals open.** Half a minute later anyone can decrypt every pick from what is on the chain and `open` it. The contract checks each against its hash.
4. **The round starts** at least five minutes after betting closes, from the oracle's price at that time. Anyone can record it, and only that price fits.
5. **Settle** (anyone, once the last price is in): the contract compares the price at the end with the one at the start. Quick rounds end on a single price, longer ones on the average of the last six. Every price is itself an average over about five minutes, and those begin after betting closes.
6. **Pay out** (anyone can trigger it; the money only goes to the bettor): winners get their stake back plus a share of the losing stakes in proportion to their own. The 2% fee comes out of that share only, so **a winner never gets back less than they put in**.

If the price ends exactly where it started, nobody picked the winning side, or a price is still missing six hours later, everyone gets their full stake back. There is no admin: nobody can change a market, move the pool, or pause payouts.

## What is private, and what isn't

| | Before betting closes | After |
|---|---|---|
| Which way you bet | **Hidden from everyone, including us** | Public |
| How the pool splits | **Hidden**, apart from house money (below) | Public |
| Your account, your stake, when you bet | Public | Public |

One thing can still give your side away: **your other bets.** When the seals of one market open, everyone sees which way you leaned there, while your bets on later ones are still sealed. With two bets on one currency, the first to open hints at the other.

**What you have to trust.** The key to a seal is a signature that [drand](https://drand.love), a network of independent organisations, publishes at a set time ([tlock](https://github.com/drand/tlock-js)). Until then it doesn't exist, unless a threshold of drand's operators collude to make it early. They could then read picks, but not change one or move any money.

**What the contract doesn't check:** whether a seal contains a real pick, because it can't look inside. A junk seal can't be opened and counts as lost. It can also hold up that market's payouts for up to 24 hours after settlement.

**House money.** Our keeper puts the same amount on each side of the markets it opens, so that there is always something to win: 25 TUSD, or 10 on a quick market. The app labels these bets "House". The keeper is an ordinary bettor and can't read picks early.

## Betting last

Winners share the losing stakes by size alone, so waiting costs nothing. If it also tells you more, the last to bet live off everyone else. Our first version had that problem twice.

**The line was known.** Everyone bet above or below a line set at the opening, and near the end you could see which side the rate was on. We replayed those rules on mainnet prices from 21 to 28 December 2026. Always taking that side as betting closed was right about 8 times in 10.

**So was part of the price.** Reflector's price for 12:00 isn't the price at 12:00. It is [an average of the five minutes up to then](https://github.com/reflector-network/reflector-node/blob/master/docs/how-it-works.md). Someone watching an exchange therefore knows part of it before it comes out. We compared eight days of Reflector's coin prices with Coinbase's. On quick coin rounds under the first rules, a bettor with a live price would have been right about 19 times in 20. Taking the line from the first price after closing isn't enough: they would still have been right 62% of the time if betting closed just as the line was taken, and 56% if it closed two minutes before.

**Now a round starts from a price whose five minutes haven't begun when betting closes.** Betting closes, five minutes pass, and Reflector's price for the end of those five minutes is the start. The contract refuses a market with a shorter gap. The same rule holds for a market with a line from the start: the first price that counts for its result must be averaged wholly after closing.

| How often a bet made as betting closes was right | First version | Now |
|---|---|---|
| Quick rounds on currencies, following Reflector | 82% (549 of 669) | 48% to 52% of about 650 |
| Quick rounds on coins, with a live exchange price | 95% (3,168 of 3,342) | 47% to 49% of about 3,300 |
| Longer markets, following Reflector | 82% (82 of 100) | 50% to 62% of about 90. They end at only 17 different times, so this says little |

"Now" is a range because we tried following the last few minutes, the last hour and so on. On the coins, luck alone gives 47% to 53%: three coins that mostly move together are little more evidence than one.

What this does and doesn't show:

- **It closes the two ways to win late that we measured.** It doesn't prove there are no others. We had no live feed for currencies, some of whose sources Reflector refreshes less often than every minute, and we compared coins with one exchange only.
- **A quick round is close to a coin toss.** That is fair to everyone in it, but winning one says nothing about skill. The longer markets, of 6, 12 and 24 hours, leave more room for a view.
- **It isn't a new idea.** [PancakeSwap Prediction](https://docs.pancake.xyz/play/prediction/prediction-faq) also locks a price when betting ends and compares a later one with it. What we add is that the picks are sealed until then.
- **It takes longer.** A quick round used to pay out in about 16 to 26 minutes.

To repeat it, after `npm ci`: `node scripts/replay.mjs` works from [prices we saved](scripts/data/reflector-fx-2026-12-28.csv), and `node scripts/live-price.mjs` compares [Reflector's coin prices](scripts/data/reflector-coins-2026-12-29.csv) with Coinbase's, which it downloads.

To see it on testnet, run `npm run demo`. In our run on 29 December, three of our own test accounts bet with [their picks sealed](https://stellar.expert/explorer/testnet/tx/207cdca49ef7367079fa46ed063934a270f0fac70afc4687844e20c24ffc2484). A stranger's account then [recorded the starting price](https://stellar.expert/explorer/testnet/tx/bd6409073138d01597bd0d43229a3d671ce0111001154621b34fd622f5a2a456), 5.6804 at 16:40 UTC, seven minutes after betting closed. The price at 16:50 was 5.6793, so USD/BRL had gone down. The stranger [settled the round](https://stellar.expert/explorer/testnet/tx/1ef0ea529889d43a55d9076c4f9a0c60822a53bf977c55bcb0052cf90fb46f15) and the winners [were paid in full](https://stellar.expert/explorer/testnet/tx/ea8020fd31a2c53f86e551f06f6dace2d149bf8e56261ffa024cda3beb29e507). All hashes are in [`demo-2026-12-29T1630.json`](deployments/demo-2026-12-29T1630.json). A second run, on bitcoin and from a clean clone, [passed too](deployments/demo-2026-12-29T165145.json).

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
scripts/replay.mjs        how often late bets win, on a week of saved prices (no keys)
scripts/live-price.mjs    the same for someone with a live exchange price (no keys)
scripts/verify.mjs        checks every mirrored price against mainnet (no keys)
.github/workflows/        tests, the keeper, and publishing the app to GitHub Pages
docs/details.md           the demo, the price copy, the keeper and refunds in more detail
deployments/              contract IDs, and evidence from end-to-end runs
```

## Licence

[MIT](LICENSE)
