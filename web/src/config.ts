import deployment from "../../deployments/testnet.json";

export const COVER = deployment.cover;
export const FAUCET = deployment.faucet.contract;
export const MIRROR = deployment.mirrorOracle;
export const TOKEN = deployment.token;
export const MAINNET_ORACLE = deployment.mirroredFrom.oracle;
export const FEE_BPS = BigInt(deployment.feeBps);

/** Currencies the app offers, as people say them after "I spend". */
export const CURRENCIES: Record<string, string> = {
  BRL: "Brazilian reais",
  MXN: "Mexican pesos",
  NGN: "Nigerian naira",
  PHP: "Philippine pesos",
  INR: "Indian rupees",
};

export const contractUrl = (id: string) => `https://stellar.expert/explorer/testnet/contract/${id}`;
export const txUrl = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
