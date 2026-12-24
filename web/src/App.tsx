import type { Keypair } from "@stellar/stellar-sdk";
import { useCallback, useEffect, useState } from "react";
import { balanceOf, collectTestDollars, savedAccount, setUpAccount } from "./account";
import { MAINNET_ORACLE, MARKETS, MIRROR, contractUrl, txUrl } from "./config";
import { explain } from "./errors";
import { dayTime, tusd } from "./format";
import { type World, loadWorld } from "./market";
import { MarketsView } from "./MarketsView";
import { MyBets } from "./MyBets";

const REFRESH_MS = 60_000;
const STALE_SECONDS = 2 * 3600;

const VIEWS = { markets: "Markets", mine: "My bets" } as const;
type View = keyof typeof VIEWS;

interface Notice {
  text: string;
  hash?: string;
  bad?: boolean;
}

/** Runs one action at a time: shows progress, reports the result, reloads. */
export type Act = (progress: string, done: string, action: () => Promise<{ hash: string }>) => Promise<void>;

export interface ViewProps {
  world: World;
  account: Keypair | null;
  busy: boolean;
  now: number;
  act: Act;
  openAccount: () => void;
}

/** The current Unix time, ticking every second. */
function useNow() {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const timer = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const viewFromHash = (): View => {
  const v = location.hash.slice(1);
  return v in VIEWS ? (v as View) : "markets";
};

export function App() {
  const [view, setView] = useState(viewFromHash);
  const [account, setAccount] = useState<Keypair | null>(null);
  const [balance, setBalance] = useState<bigint | null>(null);
  const [world, setWorld] = useState<World | null>(null);
  const now = useNow();
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const me = account?.publicKey() ?? null;

  const refresh = useCallback(async () => {
    try {
      const [w, b] = await Promise.all([loadWorld(me), me ? balanceOf(me) : null]);
      setWorld(w);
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

  const shared = { account, busy: busy !== null, act, openAccount, now };
  const newest = world ? Math.max(0, ...Object.values(world.spots).map((s) => s.at)) : 0;

  return (
    <>
      <header className="bar">
        <a className="name" href="#markets">fx-markets</a>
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
        {world && world.loadedAt - newest > STALE_SECONDS && (
          <p className="problem">
            Prices were last copied {dayTime(newest)}, so the rates below may be out of date. Bets already placed still settle on the right price.
          </p>
        )}
        {!world && !loadError && <p className="loading">Loading markets from Stellar…</p>}
        {world && view === "markets" && <MarketsView world={world} {...shared} />}
        {world && view === "mine" && <MyBets world={world} {...shared} />}
      </main>

      <footer>
        <p>
          This runs on Stellar's test network with test money. Your test account is stored only in this browser. Stakes and accounts are public; only the pick is hidden, until betting closes.
        </p>
        <p>
          Check it yourself: <a href={contractUrl(MARKETS)}>the markets contract</a>,{" "}
          <a href={contractUrl(MIRROR)}>the price copy it settles on</a>, and{" "}
          <a href={`https://stellar.expert/explorer/public/contract/${MAINNET_ORACLE}`}>the Reflector feed on mainnet it is copied from</a>.
        </p>
      </footer>
    </>
  );
}
