import type { Keypair } from "@stellar/stellar-sdk";
import { useCallback, useEffect, useState } from "react";
import { balanceOf, collectTestDollars, savedAccount, setUpAccount } from "./account";
import { BuyCover } from "./BuyCover";
import { COVER, MAINNET_ORACLE, MIRROR, contractUrl, txUrl } from "./config";
import { explain } from "./errors";
import { dayTime, tusd } from "./format";
import { type Market, loadMarket } from "./market";
import { MyCover } from "./MyCover";
import { SellCover } from "./SellCover";

const REFRESH_MS = 60_000;
const STALE_SECONDS = 2 * 3600;

const VIEWS = { buy: "Buy cover", sell: "Sell cover", mine: "My cover" } as const;
type View = keyof typeof VIEWS;

interface Notice {
  text: string;
  hash?: string;
  bad?: boolean;
}

/** Runs one action at a time: shows progress, reports the result, reloads the market. */
export type Act = (progress: string, done: string, action: () => Promise<{ hash: string }>) => Promise<void>;

const viewFromHash = (): View => {
  const v = location.hash.slice(1);
  return v in VIEWS ? (v as View) : "buy";
};

export function App() {
  const [view, setView] = useState(viewFromHash);
  const [account, setAccount] = useState<Keypair | null>(null);
  const [balance, setBalance] = useState<bigint | null>(null);
  const [market, setMarket] = useState<Market | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const me = account?.publicKey() ?? null;

  const refresh = useCallback(async () => {
    try {
      const [m, b] = await Promise.all([loadMarket(me), me ? balanceOf(me) : null]);
      setMarket(m);
      setBalance(b);
      setLoadError(null);
    } catch (e) {
      setLoadError(explain(e));
    }
  }, [me]);

  useEffect(() => {
    const onHash = () => { setView(viewFromHash()); setNotice(null); };
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    // An account saved by an interrupted setup can't hold test dollars yet.
    const saved = savedAccount();
    if (saved) balanceOf(saved.publicKey()).then((b) => b !== null && setAccount(saved), () => setAccount(saved));
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  const act: Act = async (progress, done, action) => {
    setBusy(progress);
    setNotice(null);
    try {
      const { hash } = await action();
      setNotice({ text: done, hash });
    } catch (e) {
      setNotice({ text: explain(e), bad: true });
    }
    await refresh();
    setBusy(null);
  };

  const openAccount = async () => {
    setNotice(null);
    setBusy("Creating a testnet account");
    try {
      setAccount(await setUpAccount(setBusy));
      setNotice({ text: "Your test account is ready, with test dollars to spend." });
    } catch (e) {
      setNotice({ text: explain(e), bad: true });
    }
    setBusy(null);
  };

  const shared = { account, busy: busy !== null, act, openAccount };
  const newest = market ? Math.max(0, ...Object.values(market.spots).map((s) => s.at)) : 0;

  return (
    <>
      <header className="bar">
        <a className="name" href="#buy">fx-markets</a>
        <nav aria-label="Main">
          {(Object.keys(VIEWS) as View[]).map((v) => (
            <a key={v} href={`#${v}`} aria-current={v === view ? "page" : undefined}>{VIEWS[v]}</a>
          ))}
        </nav>
        <div className="purse">
          {account ? (
            <>
              <strong>{balance === null ? "…" : tusd(balance)}</strong> test dollars{" "}
              <button
                className="link"
                disabled={busy !== null}
                onClick={() => act("Collecting test dollars", "Collected 1,000 test dollars.", () => collectTestDollars(account))}
              >
                Get more
              </button>
            </>
          ) : (
            <button className="link" disabled={busy !== null} onClick={openAccount}>Create a test account</button>
          )}
        </div>
      </header>

      <div className="status" role="status">
        {busy && <p className="working">{busy}…</p>}
        {!busy && notice && (
          <p className={notice.bad ? "bad" : "good"}>
            {notice.text} {notice.hash && <a href={txUrl(notice.hash)}>See the transaction</a>}
          </p>
        )}
      </div>

      <main>
        {loadError && (
          <p className="problem">{loadError} <button className="link" onClick={refresh}>Try again</button></p>
        )}
        {market && market.loadedAt - newest > STALE_SECONDS && (
          <p className="problem">
            Prices were last copied {dayTime(newest)}, so today's rates may be out of date. Cover you already hold is not affected.
          </p>
        )}
        {!market && !loadError && <p className="loading">Loading rates and cover from Stellar…</p>}
        {market && view === "buy" && <BuyCover market={market} {...shared} />}
        {market && view === "sell" && <SellCover market={market} {...shared} />}
        {market && view === "mine" && <MyCover market={market} {...shared} />}
      </main>

      <footer>
        <p>
          This runs on Stellar's test network with test money. Your test account is stored only in this browser.
        </p>
        <p>
          Check it yourself: <a href={contractUrl(COVER)}>the cover contract</a>,{" "}
          <a href={contractUrl(MIRROR)}>the price copy it settles on</a>, and{" "}
          <a href={`https://stellar.expert/explorer/public/contract/${MAINNET_ORACLE}`}>the Reflector feed on mainnet it is copied from</a>.
        </p>
      </footer>
    </>
  );
}
