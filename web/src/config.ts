import { UNIT, isCrypto, marketsOf } from "@fx-markets/client";
import deployment from "../../deployments/testnet.json";

export const MARKETS = deployment.markets;
/** Reads markets and bets from the contract they are on: this one, or the one it replaced. */
export const chain = marketsOf(deployment);
/** Markets below FIRST_MARKET are on the contract that this one replaced. */
export const { contractOf, firstMarket: FIRST_MARKET } = chain;
/** Both, if there are two. */
export const CONTRACTS = [...new Set([MARKETS, contractOf(0)])];
export const FAUCET = deployment.faucet.contract;
export const MIRROR = deployment.mirrorOracle;
export const KEEPER = deployment.keeper;
export const TOKEN = deployment.token;
export const MAINNET_ORACLES = deployment.mirroredFrom;
export const FEE_BPS = deployment.feeBps;
export const MIN_STAKE = BigInt(deployment.minStake) * UNIT;

/** Currencies and coins the app has markets on, and what to call them. */
export const CURRENCIES: Record<string, string> = {
  BRL: "Brazilian real",
  MXN: "Mexican peso",
  NGN: "Nigerian naira",
  PHP: "Philippine peso",
  INR: "Indian rupee",
  BTC: "Bitcoin",
  ETH: "Ether",
  XLM: "Stellar lumens",
};

/** What the longer markets are on. Quick ones are on a coin only while currency markets are shut. */
export const LISTED = Object.keys(CURRENCIES).filter((c) => !isCrypto(c));

export const SYMBOLS: Record<string, string> = { BRL: "R$", MXN: "$", NGN: "₦", PHP: "₱", INR: "₹", BTC: "₿", ETH: "Ξ", XLM: "✦" };

export const accountUrl = (id: string) => `https://stellar.expert/explorer/testnet/account/${id}`;
export const contractUrl = (id: string) => `https://stellar.expert/explorer/testnet/contract/${id}`;
export const mainnetUrl = (id: string) => `https://stellar.expert/explorer/public/contract/${id}`;
export const txUrl = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
