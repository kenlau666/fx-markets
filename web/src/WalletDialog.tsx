import { useEffect, useRef } from "react";
import type { ViewProps } from "./App";
import { accountUrl } from "./config";
import { dollars } from "./format";
import { onPhone } from "./phone";
import { shorten } from "./Pool";

const VARIAL = "https://varialwallet.com";

/** The connected wallet, or what is missing before one can be connected. */
export function WalletDialog({ show, account, balance, busy, connect, connectVarial, tryIt, disconnect, collect, onClose }: Pick<ViewProps, "account" | "balance" | "busy" | "connect" | "tryIt"> & {
  show: "missing" | "network" | "account"; connectVarial: () => void; disconnect: () => void; collect: () => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const id = account?.publicKey();
  return (
    <dialog ref={dialog} className="moment" aria-labelledby="wallet-title" onClose={onClose}>
      {show === "missing" && onPhone() && (
        <>
          <h2 id="wallet-title">Bet with a test account</h2>
          <p>The Varial wallet connects to this site only on a computer. Here, you can bet with a test account that is kept in this browser. It comes with 1,000 test dollars.</p>
          <div className="moment-actions">
            <button className="primary" disabled={busy} onClick={tryIt}>Get a test account</button>
          </div>
        </>
      )}
      {show === "missing" && !onPhone() && (
        <>
          <h2 id="wallet-title">Get the Varial wallet</h2>
          <p>Varial, called Freighter until October 2026, is a Stellar wallet for browsers on a computer. You approve every bet in it, and your keys stay there.</p>
          <ol className="wallet-steps">
            <li>Install the browser extension and create a wallet.</li>
            <li>In Varial, switch the network to <strong>Testnet</strong>.</li>
            <li>Come back and reload this page.</li>
          </ol>
          <div className="moment-actions">
            <a className="button primary" href={VARIAL} target="_blank" rel="noreferrer">Get Varial</a>
            <button disabled={busy} onClick={tryIt}>Try it without a wallet</button>
          </div>
        </>
      )}
      {show === "network" && (
        <>
          <h2 id="wallet-title">Switch Varial to Testnet</h2>
          <p>Your wallet is on another network. fx-markets runs on Stellar's test network, so it never asks for real money. Change the network in Varial, then connect again.</p>
          <div className="moment-actions">
            <button className="primary" disabled={busy} onClick={connect}>Connect again</button>
          </div>
        </>
      )}
      {show === "account" && account && id && (
        <>
          <h2 id="wallet-title">{balance === undefined ? "Your account" : `${dollars(balance ?? 0n)} to bet`}</h2>
          <p>
            {account.asks ? "Account" : "Test account"} <a href={accountUrl(id)} target="_blank" rel="noreferrer">{shorten(id)}</a>, on Stellar testnet. Test money only.
            {!account.asks && " Its key is kept in this browser, so clearing the browser's data loses the account."}
          </p>
          <div className="moment-actions">
            <button className="primary" disabled={busy} onClick={balance === null ? connect : collect}>Get 1,000 test dollars</button>
            {!account.asks && !onPhone() && <button disabled={busy} onClick={connectVarial}>Use Varial instead</button>}
            <button onClick={disconnect}>{account.asks ? "Disconnect" : "Leave"}</button>
          </div>
        </>
      )}
      <button className="close" aria-label="Close" onClick={() => dialog.current?.close()}>×</button>
    </dialog>
  );
}
