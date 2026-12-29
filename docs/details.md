# Details

More on what the [README](../README.md) sums up.

## The demo

`npm run demo` needs only Node 22+. It takes about 15 minutes, because it settles on a real price that doesn't exist yet when it starts. It:

1. creates six throwaway testnet accounts, a test token, and its own copies of the oracle and markets contracts, from the same WASM as the shared deployment;
2. copies today's USD/BRL rate from Reflector on Stellar mainnet and opens a market on it;
3. has three players bet on hidden picks at the same time;
4. tries to decrypt the picks before betting closes, and checks that it can't;
5. after closing, has a stranger's account open all three picks using only what is on the chain;
6. settles, checks the price matches mainnet Reflector, pays the winners without their help, and checks every balance to the last unit.

To keep it short, the demo averages a single 5-minute period; the shared markets average six. `CURRENCY=MXN npm run demo` (or NGN, INR, KES, …) uses another currency. Each run writes its transaction hashes to `deployments/demo-<time>.json`.

**The one-command demo, run from a clean clone with no keys (24 Dec 2026).** Three players bet at the same moment on whether USD/BRL would be below or above 5.6516: Ana 10 TUSD, Ben 40, Caro 30. While betting was open, drand was asked for the key to their picks and it didn't exist yet. After closing, a stranger's account opened all three picks from the chain. Mainnet Reflector's price for the settlement time was 5.6510, so "below" won. Ana was paid 19.80 and Caro 59.40, both triggered by the stranger, the fee was 0.80, and the contract ended at 0. See [Ana's hidden bet](https://stellar.expert/explorer/testnet/tx/0625c1de0e92a867926918132410d29b0dc19b749a2c18aaa35aa437f9ea2abc), [her pick being opened](https://stellar.expert/explorer/testnet/tx/c97299db4c7dcabe6fb463f5a5a5f9a54d3816a4307a18da56b7cb46abf81bc6), [the settlement](https://stellar.expert/explorer/testnet/tx/7ec7b6293d9786b4dc4516e8afe18fe8911196240fcab27eb94c5cbb0523231c) and [her payout](https://stellar.expert/explorer/testnet/tx/68309a1cf660bf63bfb1233d47c0cd0760b488071dcd5ef29a876a0d12676967). All hashes are in [`deployments/demo-2026-12-24T0542.json`](../deployments/demo-2026-12-24T0542.json).

**On the shared contract:** the hosted job's script opened both picks of market #16, [settled it](https://stellar.expert/explorer/testnet/tx/3734a45199497b763834f7178a7bcf7364c61c40ff1aab87d12e347d49123644) and paid the winner, with nobody else involved.

Two earlier versions are retired and listed in [`testnet.json`](../deployments/testnet.json): a market where winners had to come back and reveal (18 Dec), and a currency-cover product (23 Dec). Their evidence files are still in [`deployments/`](../deployments).

## When stakes go back

Everyone gets their full stake back if the average equals the strike, nobody picked the winning side, or the oracle still lacks a price the market needs six hours after settlement time.

Our markets average six prices and need all six. If one never arrives, that market is refunded, even though the other five may point clearly one way. We prefer that to letting someone settle early on the part of the window that suits them. (Markets opened before we made this change, on 28 December, still accept three; a market's terms can't be altered.) A quick market settles on a single price.

The token, oracle, minimum stake and fee (5% at most) are fixed when the contract is deployed.

## Track records

The app works an account's record out from the chain, in your browser. Nobody has to publish it, and a link to it works for anyone.

- It covers the account's latest 500 bets, and says so if there are more.
- Only markets our keeper opened count. Anyone can open a market with a line that is nearly decided, and win it against a second account of their own. The page says how many bets it leaves out.
- Quick markets are scored apart, on a line of their own. In our replay of a week of mainnet prices, always betting on the side the rate was on as betting closed won 549 of 669 quick rounds (82%), and 294 of 332 (89%) when rates within 0.01% of the line were skipped. That is dozens of wins a day with no view on the currency.
- The longer markets reward waiting too: the same replay won 82 of 100 (82%), and 63 of 68 (93%) when rates within 0.05% of the line were skipped. That is a small sample, and markets on one currency overlap. But there are about 25 a day, against more than 100 quick ones, and betting closes hours before the price.
- To repeat the replay, run `npm ci && node scripts/replay.mjs`. It applies the keeper's own rules to [the prices we saved](../scripts/data/reflector-fx-2026-12-28.csv), and needs no network.
- Several bets on one market are one result, so splitting a stake doesn't add wins.
- Refunds are neither wins nor losses. A win counts whether or not it has been collected. A seal that never opens is a loss.
- Nothing counts until payouts can start. A pick that is still sealed shows only what the chain shows: the market and the stake.

If you have two bets on one currency, the first to open hints at the other, and the page puts them side by side. Remember that before you share a link.

What it can't show is whether the same person has other accounts with worse records, or how late each bet was made.

## Why a mirror oracle

Reflector's FX feed on **testnet** barely moves (a few changes a day), while the **mainnet** feed updates every 5 minutes. To settle on real prices, a relayer copies mainnet Reflector prices into `contracts/mirror-oracle` on testnet.

**What you have to trust, and how to check it:** only the relayer key can write prices, so it could write a false one. Each price keeps its mainnet timestamp, so anyone can compare the mirror with mainnet while mainnet still holds that history (about 24 hours):

```sh
npm run verify
```

`verify` needs no keys. It exits 0 if every mirrored price matches mainnet, 1 on any mismatch, and 2 if nothing could be compared (the relayer hasn't run in the last day). The mirror is only fresh while the relayer runs.

The mirror's read functions match Reflector v7 (`lastprice`, `price`, `prices`, `decimals`, `resolution`, `assets`, `last_timestamp`), so the markets contract points at the real Reflector oracle on mainnet without code changes.

## Coins, while currency markets are shut

Currencies don't trade at weekends, on Christmas Day or on New Year's Day. A quick market that settles then is on bitcoin, ether or lumens, whichever has moved most in the last hour and a half. There are no longer markets on coins, and none on weekdays. As of 29 December 2026 no coin round has run on the shared contract: the first is due at 00:00 UTC on 1 January.

- **When:** from Friday 21:00 to Sunday 22:00 UTC, and all of 25 December and 1 January. The settlement time decides, so the last round on a currency that week settles at 20:50 on Friday.
- **Prices:** Reflector's crypto oracle on mainnet, copied like the currencies. The keeper starts two and a half hours early, to see how much each coin moves, and stops when the last round is settled. If one of the two oracles is down, the other's markets still settle. A price waits an hour for the oracle that is in use at the time, and four minutes for the other. What is still missing then can't be added later, so a market that needs it is refunded.
- **Above and below:** a coin is quoted in dollars, and a currency per dollar. So a stronger coin ends above its line, and a stronger currency below. The contract only compares prices, so the same one takes both.

## Who keeps it running

A GitHub Actions job, [`keep.yml`](../.github/workflows/keep.yml), copies prices, opens sealed picks, settles markets, pays winners and opens new markets. It makes a pass about once a minute for most of the six hours a job may last, and then starts the next run. If that fails, GitHub's schedule starts one.

A gap is still possible, and then:
- **Prices reach testnet late.** The app says so. Nobody can settle until every price a market needs is there, because only our relayer can write them. The next pass fetches what is missing from mainnet's 24-hour history, so the result is the same, only later.
- **After six hours without them, stakes go back.** Anyone can then settle the market as a refund.
- **Everything else can be done by anyone.** The app has buttons to record the open picks and to settle.

The keeper opens a quick market only if it can finish it: settle it and pay the winners before its run ends. So there are none for the last stretch of each run, and until the next one starts.

To run one pass by hand, only while the hosted job is not running, or to keep the shared mirror fresh (both need our keys; from `scripts/`, after `npm ci`):

```sh
RELAYER_SECRET=$(stellar keys show fx-relayer) KEEPER_SECRET=$(stellar keys show fx-keeper) npm run keep
RELAYER_SECRET=$(stellar keys show fx-relayer) npm run relay
```
