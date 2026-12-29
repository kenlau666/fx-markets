import { useEffect, useRef } from "react";
import type { ViewProps } from "./App";
import { accountUrl } from "./config";
import { dollars } from "./format";
import { onPhone } from "./PhoneNotice";
import { shorten } from "./Pool";

const VARIAL = "https://varialwallet.com";

/** The connected wallet, or what is missing before one can be connected. */
export function WalletDialog({ show, account, balance, busy, connect, disconnect, collect, onClose }: Pick<ViewProps, "account" | "balance" | "busy" | "connect"> & {
  show: "missing" | "network" | "account"; disconnect: () => void; collect: () => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const id = account?.publicKey();
  return (
    <dialog ref={dialog} className="moment" aria-labelledby="wallet-title" onClose={onClose}>
      {show === "missing" && onPhone() && (
        <>
          <h2 id="wallet-title">Bet from a computer</h2>
          <p>Bets are signed in the Varial browser extension, and phone browsers can't run it. Varial's own phone app doesn't connect to this site yet. Open this page in Chrome or Firefox on a computer to bet.</p>
          <div className="moment-actions">
            <a className="button primary" href="#video" onClick={onClose}>Watch a round</a>
          </div>
        </>
      )}
      {show === "missing" && !onPhone() && (
        <>
          <h2 id="wallet-title">Get the Varial wallet</h2>
          <p>Varial, called Freighter until October 2026, is a Stellar wallet for browsers on a computer. You can watch the markets without it, but betting needs it.</p>
          <ol className="wallet-steps">
            <li>Install the browser extension and create a wallet.</li>
            <li>In Varial, switch the network to <strong>Testnet</strong>.</li>
            <li>Come back and reload this page.</li>
          </ol>
          <div className="moment-actions">
            <a className="button primary" href={VARIAL} target="_blank" rel="noreferrer">Get Varial</a>
            <button onClick={() => location.reload()}>Reload</button>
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
      {show === "account" && id && (
        <>
          <h2 id="wallet-title">{balance === undefined ? "Your wallet" : `${dollars(balance ?? 0n)} to bet`}</h2>
          <p>Account <a href={accountUrl(id)} target="_blank" rel="noreferrer">{shorten(id)}</a>, on Stellar testnet. Test money only.</p>
          <div className="moment-actions">
            <button className="primary" disabled={busy} onClick={balance === null ? connect : collect}>Get 1,000 test dollars</button>
            <button onClick={disconnect}>Disconnect</button>
          </div>
        </>
      )}
      <button className="close" aria-label="Close" onClick={() => dialog.current?.close()}>×</button>
    </dialog>
  );
}
