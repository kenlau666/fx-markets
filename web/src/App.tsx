import type { Keypair } from "@stellar/stellar-sdk";
import { useCallback, useEffect, useMemo, useState } from "react";
import { balanceOf, collectTestDollars, savedAccount, setUpAccount } from "./account";
import { type Activity, loadActivity } from "./activity";
import { MAINNET_ORACLE, MARKETS, MIRROR, contractUrl, txUrl } from "./config";
import { Logo, SecurityTint } from "./Envelope";
import { explain } from "./errors";
import { dayTime, dollars } from "./format";
import { type World, loadWorld, withHistory } from "./market";
import { MarketView } from "./MarketView";
import { MyBets } from "./MyBets";
import { type History, loadHistory } from "./rates";
import { sawWin, unseenWin } from "./picks";
import { WinDialog } from "./WinDialog";

const REFRESH_MS = 60_000;
/** Refresh faster while a market is about to close, or its picks are being recorded. */
const BUSY_REFRESH_MS = 15_000;
const BUSY_SECONDS = 180;
const NOTICE_MS = 9_000;
const STALE_SECONDS = 2 * 3600;

interface Notice {
  text: string;
  hash?: string;
  bad?: boolean;
}

/**
 * Runs one action at a time, shows progress and reloads. Reports the result as a message
 * unless `done` is null, for callers that show it themselves. Resolves to the error, if any.
 */
export type Act = (progress: string, done: string | null, action: () => Promise<{ hash: string }>) => Promise<string | null>;

export interface ViewProps {
  world: World;
  history: History | null;
  activity: Activity[];
  account: Keypair | null;
  balance: bigint | null;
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

export function App() {
  const [route, setRoute] = useState(() => location.hash.slice(1));
  const [account, setAccount] = useState<Keypair | null>(null);
  const [balance, setBalance] = useState<bigint | null>(null);
  const [loaded, setLoaded] = useState<World | null>(null);
  const [history, setHistory] = useState<History | null>(null); // null until the first try
  const [activity, setActivity] = useState<Activity[]>([]);
  const now = useNow();
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null); // what is running; "" if it shows its own progress
  const [notice, setNotice] = useState<Notice | null>(null);
  const [wins, setWins] = useState(0); // wins shown since the page opened
  const me = account?.publicKey() ?? null;
  const world = useMemo(() => loaded && withHistory(loaded, history ?? {}), [loaded, history]);

  const refresh = useCallback(async () => {
    // The chart and the feed are extras: the app works without them.
    loadHistory().then(setHistory, () => setHistory((h) => h ?? {}));
    loadActivity().then(setActivity, () => {});
    try {
      const [w, b] = await Promise.all([loadWorld(me), me ? balanceOf(me) : null]);
      setLoaded(w);
      setBalance(b);
      setLoadError(null);
    } catch (e) {
      setLoadError(explain(e));
    }
  }, [me]);

  useEffect(() => {
    const onHash = (e: HashChangeEvent) => {
      setRoute(location.hash.slice(1));
      setNotice(null);
      if (e.oldURL.endsWith("#mine") || e.newURL.endsWith("#mine")) scrollTo(0, 0); // another page
    };
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    // An account saved by an interrupted setup can't hold test dollars yet.
    const saved = savedAccount();
    if (saved) balanceOf(saved.publicKey()).then((b) => b !== null && setAccount(saved), () => setAccount(saved));
  }, []);

  const closing = [...(loaded?.markets.values() ?? [])].some((m) => Math.abs(m.closeAt - now) < BUSY_SECONDS);
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => {
    const timer = setInterval(refresh, closing ? BUSY_REFRESH_MS : REFRESH_MS);
    return () => clearInterval(timer);
  }, [refresh, closing]);

  // Good news doesn't need dismissing.
  useEffect(() => {
    if (!notice || notice.bad) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  const act: Act = async (progress, done, action) => {
    let error: string | null = null;
    setBusy(done ? progress : "");
    setNotice(null);
    try {
      const { hash } = await action();
      if (done) setNotice({ text: done, hash });
    } catch (e) {
      error = explain(e);
      if (done) setNotice({ text: error, bad: true });
    }
    await refresh();
    setBusy(null);
    return error;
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

  const shared = { account, balance, busy: busy !== null, act, openAccount, now, history, activity };
  const win = useMemo(() => world && unseenWin(world), [world, wins]);
  const onMine = route === "mine";
  const links = [
    { href: "#", name: "Markets", current: !onMine },
    { href: "#mine", name: "My bets", current: onMine },
  ];

  return (
    <>
      <SecurityTint />
      <header className="bar">
        <a className="name" href="#"><Logo /> fx-markets</a>
        <nav className="sections" aria-label="Main">
          {links.map((l) => <a key={l.name} href={l.href} aria-current={l.current ? "page" : undefined}>{l.name}</a>)}
        </nav>
        {account ? (
          <div className="purse">
            <span><strong>{balance === null ? "…" : dollars(balance)}</strong> test<span className="wide"> dollars</span></span>
            <button
              className="quiet"
              disabled={busy !== null}
              onClick={() => act("Collecting test dollars", "Collected 1,000 test dollars.", () => collectTestDollars(account))}
            >
              Get more
            </button>
          </div>
        ) : (
          <div className="purse"><button className="quiet" disabled={busy !== null} onClick={openAccount}>Create a test account</button></div>
        )}
      </header>

      <div className="status" role="status">
        {busy && <p className="working">{busy}…</p>}
        {busy === null && notice && (
          <p className={notice.bad ? "bad" : "good"}>
            {notice.text} {notice.hash && <a href={txUrl(notice.hash)}>See the transaction</a>}
            <button className="close" aria-label="Dismiss" onClick={() => setNotice(null)}>×</button>
          </p>
        )}
      </div>

      <main>
        {loadError && (
          <p className="problem">{loadError} <button className="quiet" onClick={refresh}>Try again</button></p>
        )}
        {world && now - world.copiedAt > STALE_SECONDS && (
          <p className="problem">
            Markets settle on a testnet copy of Reflector's prices, last updated {dayTime(world.copiedAt)}. Settling may
            run late, but every bet still settles on the price from its own settlement time.
          </p>
        )}
        {!world && !loadError && <p className="loading">Loading markets from Stellar…</p>}
        {world && (onMine ? <MyBets world={world} {...shared} /> : <MarketView world={world} route={route} {...shared} />)}
      </main>

      <footer>
        <p>
          This runs on Stellar's test network with test money. Your test account is stored only in this browser. Stakes and accounts are public; only the pick is hidden, until betting closes.
        </p>
        <p>
          Settlement prices are Reflector's mainnet prices, copied to testnet by our relayer. Check it yourself:{" "}
          <a href={contractUrl(MARKETS)}>the markets contract</a>,{" "}
          <a href={contractUrl(MIRROR)}>the price copy it settles on</a>, and{" "}
          <a href={`https://stellar.expert/explorer/public/contract/${MAINNET_ORACLE}`}>the Reflector feed on mainnet it is copied from</a>.
        </p>
      </footer>

      {win && (
        <WinDialog key={`${win.market.id}.${win.bet.id}`} {...win} onClose={() => { sawWin(win.bet); setWins(wins + 1); }} />
      )}
    </>
  );
}
