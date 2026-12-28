import { UNIT } from "@fx-markets/client";
import deployment from "../../deployments/testnet.json";

export const MARKETS = deployment.markets;
export const FAUCET = deployment.faucet.contract;
export const MIRROR = deployment.mirrorOracle;
export const KEEPER = deployment.keeper;
export const TOKEN = deployment.token;
export const MAINNET_ORACLE = deployment.mirroredFrom.oracle;
export const FEE_BPS = deployment.feeBps;
export const MIN_STAKE = BigInt(deployment.minStake) * UNIT;

/** Currencies the app offers, and what to call them. */
export const CURRENCIES: Record<string, string> = {
  BRL: "Brazilian real",
  MXN: "Mexican peso",
  NGN: "Nigerian naira",
  PHP: "Philippine peso",
  INR: "Indian rupee",
};

export const SYMBOLS: Record<string, string> = { BRL: "R$", MXN: "$", NGN: "₦", PHP: "₱", INR: "₹" };

export const accountUrl = (id: string) => `https://stellar.expert/explorer/testnet/account/${id}`;
export const contractUrl = (id: string) => `https://stellar.expert/explorer/testnet/contract/${id}`;
export const txUrl = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
