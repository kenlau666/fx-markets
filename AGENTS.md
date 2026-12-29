# Agent instructions

fx-markets is a Stellar (Soroban) project: a private prediction market on currencies. Picks are timelock-encrypted until betting closes and settle on Reflector FX prices. Read `README.md` first for what it does and what is live on testnet, and `docs/details.md` for refunds, the price copy and the keeper.

## Layout

```text
contracts/markets         the markets contract (Rust, #![no_std]); no admin
contracts/mirror-oracle   Reflector-compatible oracle on testnet, written by the relayer
contracts/faucet          pays 1,000 TUSD per account per day from its own balance; no admin
client/                   ESM + JSDoc types, shared by scripts/ and web/: sealing, RPC, contract types
web/                      the app (React, Vite, TypeScript); reads chain storage directly, no backend
scripts/                  Node 22 scripts: demo, rush, keep, relay, verify, replay. lib.mjs relays prices, keeper.mjs and
                          targets.mjs decide for keep.mjs, testbed.mjs deploys throwaway contracts for demo and rush
package.json              npm workspaces, and shortcuts: `npm run app`, `demo`, `verify`, `test`
scripts/data/             a week of mainnet prices, for replay.mjs, which gives the README's late-betting figures; never edit
deployments/testnet.json  every deployed contract ID; read IDs from here, don't hard-code new ones
deployments/*-<time>.json tx hashes from end-to-end runs (evidence, never edit by hand)
```

## Build and test

Rust is pinned in `rust-toolchain.toml` (1.92.0). soroban-sdk 30 needs 1.91 or newer, and the `stellar` CLI refuses to build contracts with exactly 1.91.0.

```sh
cargo test                        # all contract tests
cargo clippy --all-targets        # must report no warnings
stellar contract build            # WASM in target/wasm32v1-none/release/
npm ci                            # one lockfile, at the root
npm test                          # client, scripts and web; web/src/testing/page.ts runs the app's own screens on jsdom, with a stand-in for Varial
npm run build -w web              # type-checks, then builds to web/dist
```

Use `stellar contract build`, not `cargo build --target wasm32v1-none`: it applies the flags and metadata the network expects.

## Scripts

| Command (in `scripts/`) | Keys needed | What it does |
|---|---|---|
| `npm run demo` | none | The one-command demo (also runs from the repo root). Deploys its own token, mirror and markets from the WASM hashes in `deployments/testnet.json`, runs one market with three hidden picks on a real mainnet price (~15 min), and checks every balance. Exit 1 on any mismatch. |
| `node rush.mjs 16 3` | none | Deploys its own contracts, then has 16 accounts bet at the same moment, 3 times, and compares what landed with the chain. Exit 1 if a bet was lost or misreported. Run it after touching `submit`, `placeBet` or the fees. |
| `npm run verify` | none | Compares every mirrored price with mainnet Reflector. Exit 0 = pass, 1 = mismatch, 2 = nothing could be compared (relayer not running). |
| `npm run relay` | `RELAYER_SECRET` | Copies mainnet Reflector FX prices to the testnet mirror, every minute. |
| `npm run keep` | `RELAYER_SECRET`, `KEEPER_SECRET` | One pass of the keeper: relay prices, open sealed picks, settle, pay winners, open new markets with house money on both sides. Quick markets only in a loop, since a single pass couldn't finish them. Safe to repeat. Exit 1 if the mirror is still stale afterwards. With `-- --loop` it makes a pass every minute or so for `KEEP_MINUTES`; that is what the hosted job (`.github/workflows/keep.yml`) runs. |

The app is published by `.github/workflows/pages.yml` when something it is built from changes on `main`. It is served under `/fx-markets/`, so keep asset paths relative (`base: "./"` in `web/vite.config.ts`).

## Keys and what each can do on testnet

- `fx-relayer`: the mirror oracle's admin. **It can write any price**, so settlement trusts it. `npm run verify` is how anyone checks it against mainnet.
- `fxdev`: issuer of the TUSD test token (can mint any amount), deployer, and fee receiver. It has no power over the markets contract: no admin function exists.
- `fx-keeper`: an ordinary bettor holding TUSD. It has no special rights in any contract.
- `fx-relayer` and `fx-keeper` are also GitHub Actions secrets, for `keep.yml`. `fxdev` is not, and must not be.
- **Run only one keeper per deployment.** The hosted job is it for the shared one: two would open duplicate markets and trip over each other's sequence numbers. To try a change, use a deployment of your own.
- The hosted job starts its own successor, from `main`, in a second job that can start workflows but doesn't get the keys. It doesn't after a run of under 5 minutes, so that a broken one can't spin; then the schedule does. Cancelling a run by hand doesn't start the next one either. To stop the keeper for good, disable the workflow.
- A change to the keeper takes effect when the next run starts, up to six hours later, unless you cancel the current run and start one by hand. Give it `minutes: 10` or so to see a hand-over.
- The keeper backs only markets it has bet on or created itself (`ownMarkets`). Anyone can create one with a strike that is nearly decided.
- What the keeper decides is in `scripts/keeper.mjs`, and when its markets open, close and settle in `scripts/targets.mjs`. Neither makes network calls, and both have tests. `keep.mjs` only carries it out.
- Keys live in the `stellar` CLI keystore (`stellar keys show <name>`). Never write a secret into a file in this repo.

## Rules for changes

- **A pick must never leave the bettor's machine unsealed before betting closes.** Not to an RPC node in a simulation, not in a log, an event, an error or a URL. Only `client/seal.mjs` handles salts.
- A track record (`web/src/record.ts`) is worked out only from what is on the chain. Never let in a pick that this browser remembers or has decrypted.
- The commitment layout is shared by `commitment_hash` in Rust and `commitmentHash` in `client/seal.mjs`. Both test the same vector; change them together or not at all.
- **Money must balance.** A settled market whose bets are all claimed leaves the contract holding 0, apart from rounding dust. A winner never gets back less than the stake.
- Bets close before the first averaged price, and seals open `SEAL_MARGIN` seconds after bets close. Keep both gaps.
- **Never send a transaction again unless it is certain that it didn't run.** `submit` in `client/stellar.mjs` knows the difference (`TxError.outcome`); reads and simulations are retried freely.
- A bet reserves its slot and `SPARE_SLOTS` more, with write bytes for each. Slots that already exist count against the ledger's write limit, so more spare slots is not simply better: measure with `rush.mjs`.
- New markets must require every price in the window (`minRecords` = `records`). With fewer, anyone can settle early on the part that suits them.
- Encode and decode contract types only in `client/markets.mjs`. Struct fields must be in byte order, or the network rejects the call.
- The markets contract's error codes start at 101, so they can't be confused with the token's (10 is "balance too low"). The faucet's start at 1.
- `drand-client` uses `@noble/hashes` v1 without declaring it. `client/package.json` declares it, so that npm puts v1 at the top level. Don't remove it.
- Every check in a contract should have a test that fails without it. Before adding a check, add that test. A mutation run (break each check, run `cargo test`) caught all 68 on 24 Dec.
- A deployed contract is immutable: after changing a contract, redeploy, update `deployments/testnet.json` (including `marketsWasmHash` / `mirrorWasmHash`, which the demo deploys from) and the README and `docs/details.md`, and run `npm run demo` again for fresh evidence.
- Uploaded WASM expires on testnet. Extend it before a deadline: `stellar contract extend --wasm-hash <hash> --ledgers-to-extend 1000000 --source fxdev --network testnet`.
