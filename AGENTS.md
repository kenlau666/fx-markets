# Agent instructions

fx-markets is a Stellar (Soroban) project: fixed-payout currency cover settled on Reflector FX prices. Read `README.md` first for what it does and what is live on testnet.

## Layout

```text
contracts/cover           the cover contract (Rust, #![no_std]); no admin
contracts/mirror-oracle   Reflector-compatible oracle on testnet, written by the relayer
contracts/faucet          pays 1,000 TUSD per account per day from its own balance; no admin
client/                   ESM + JSDoc types, shared by scripts/ and web/: RPC, contract types, pricing
web/                      the app (React, Vite, TypeScript); reads chain storage directly, no backend
scripts/                  Node 22 scripts: demo, keep, relay, verify, e2e; lib.mjs relays prices
package.json              npm workspaces, and shortcuts: `npm run app`, `demo`, `verify`, `test`
deployments/testnet.json  every deployed contract ID; read IDs from here, don't hard-code new ones
deployments/e2e-*.json    tx hashes from end-to-end runs (evidence, never edit by hand)
```

## Build and test

Rust is pinned in `rust-toolchain.toml` (1.92.0). soroban-sdk 30 needs 1.91 or newer, and the `stellar` CLI refuses to build contracts with exactly 1.91.0.

```sh
cargo test                        # all contract tests
cargo clippy --all-targets        # must report no warnings
stellar contract build            # WASM in target/wasm32v1-none/release/
npm ci                            # one lockfile, at the root
npm test                          # client, scripts and web unit tests
npm run build -w web              # type-checks, then builds to web/dist
```

Use `stellar contract build`, not `cargo build --target wasm32v1-none`: it applies the flags and metadata the network expects.

## Scripts

| Command (in `scripts/`) | Keys needed | What it does |
|---|---|---|
| `npm run demo` | none | The judge-facing demo (also runs from the repo root). Deploys its own token, mirror and cover from the WASM hashes in `deployments/testnet.json`, settles two series on real mainnet prices (~15 min), and checks every balance. Exit 1 on any mismatch. |
| `npm run verify` | none | Compares every mirrored price with mainnet Reflector. Exit 0 = pass, 1 = mismatch, 2 = nothing could be compared (relayer not running). |
| `npm run relay` | `RELAYER_SECRET` | Copies mainnet Reflector FX prices to the testnet mirror, every minute. |
| `npm run keep` | `RELAYER_SECRET`, `KEEPER_SECRET` | One pass of the hosted job (`.github/workflows/keep.yml`, every 10 minutes): relay, settle what is due, withdraw the keeper's money, keep cover on sale. Safe to repeat. Exit 1 if the mirror is still stale afterwards. |
| `npm run e2e` | `ISSUER_SECRET`, `RELAYER_SECRET` | Runs one full cover on testnet (about 30 minutes) with fresh throwaway accounts and writes `deployments/e2e-*.json`. |

## Keys and what each can do on testnet

- `fx-relayer`: the mirror oracle's admin. **It can write any price**, so settlement trusts it. `npm run verify` is how anyone checks it against mainnet.
- `fxdev`: issuer of the TUSD test token (can mint any amount), deployer, and fee receiver. It has no power over the cover contract: no admin function exists.
- `fx-keeper`: an ordinary seller holding TUSD. It has no special rights in any contract.
- `fx-relayer` and `fx-keeper` are also GitHub Actions secrets, for `keep.yml`. `fxdev` is not, and must not be.
- Keys live in the `stellar` CLI keystore (`stellar keys show <name>`). Never write a secret into a file in this repo.

## Rules for changes

- **Money must balance.** Every test that settles a series ends with the contract's token balance at exactly 0. Keep it that way when changing payouts or fees.
- Sold collateral belongs to buyers once a series triggers. `withdraw` must never return it, and `cancel` only releases unsold contracts before settlement.
- Encode and decode contract types only in `client/cover.mjs`. Struct fields must be in byte order, or the network rejects the call.
- The token's error codes overlap the cover contract's (10 is "balance too low" in one, "already settled" in the other). `web/src/errors.ts` tells them apart by method.
- Every check in a contract should have a test that fails without it. Before adding a check, add that test. A mutation run (break each check, run `cargo test`) caught all 41 on 23 Dec.
- A deployed contract is immutable: after changing a contract, redeploy, update `deployments/testnet.json` (including `coverWasmHash` / `mirrorWasmHash`, which the demo deploys from) and the README, and run `npm run e2e` and `npm run demo` again for fresh evidence.
- Uploaded WASM expires on testnet. Extend it before a deadline: `stellar contract extend --wasm-hash <hash> --ledgers-to-extend 1000000 --source fxdev --network testnet`.
