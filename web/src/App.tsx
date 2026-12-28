import type { Keypair } from "@stellar/stellar-sdk";
import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import { balanceOf, collectTestDollars, savedAccount, setUpAccount } from "./account";
import { type Activity, loadActivity } from "./activity";
import { MAINNET_ORACLE, MARKETS, MIRROR, contractUrl, txUrl } from "./config";
import { Ticker } from "./ActivityFeed";
import { Announcer, useLine } from "./Announcer";
import { SecurityTint } from "./Envelope";
import { explain } from "./errors";
import { dollars } from "./format";
import { type World, isBusy, loadWorld, withHistory } from "./market";
import { MarketView } from "./MarketView";
import { type History, loadHistory } from "./rates";
import { sawWin, unseenWin } from "./picks";
import { ArenaLoading, Hero, early } from "./Splash";
import { TopBar } from "./TopBar";
import { WinDialog } from "./WinDialog";

const MyBets = lazy(() => import("./MyBets").then((m) => ({ default: m.MyBets })));
const RecordView = lazy(() => import("./RecordView").then((m) => ({ default: m.RecordView })));

const REFRESH_MS = 60_000;
/** Refresh faster while a market closes, settles or pays out. */
const BUSY_REFRESH_MS = 15_000;
const NOTICE_MS = 9_000;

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
  refresh: () => Promise<void>;
}

/** `#mine`, `#record-<account>`, or a market (see MarketView). */
const pageOf = (route: string) => (route === "mine" ? "mine" : route.startsWith("record-") ? "record" : "markets");

/** The current Unix time, ticking every second. */
function useNow() {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    // On the second, so that a countdown neither lags nor skips.
    const wait = () => { timer = setTimeout(() => { setNow(Math.floor(Date.now() / 1000)); wait(); }, 1005 - (Date.now() % 1000)); };
    wait();
    return () => clearTimeout(timer);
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
      if (pageOf(new URL(e.oldURL).hash.slice(1)) !== pageOf(location.hash.slice(1))) scrollTo(0, 0);
    };
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    // An account saved by an interrupted setup can't hold test dollars yet.
    const saved = savedAccount();
    if (saved) balanceOf(saved.publicKey()).then((b) => b !== null && setAccount(saved), () => setAccount(saved));
  }, []);

  const eventful = loaded !== null && isBusy(loaded, now);
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => {
    const timer = setInterval(refresh, eventful ? BUSY_REFRESH_MS : REFRESH_MS);
    return () => clearInterval(timer);
  }, [refresh, eventful]);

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

  // Pressed on the first screen, before any of this had loaded.
  useEffect(() => {
    if (!early.account) return;
    early.account = false;
    if (!savedAccount()) openAccount();
  }, []);

  const line = useLine();
  const shared = { account, balance, busy: busy !== null, act, openAccount, refresh, now, history, activity };
  const win = useMemo(() => world && unseenWin(world), [world, wins]);
  const winKey = win ? `${win.market.id}.${win.bet.id}` : null;
  // The announcer goes first. Once the win is up, later announcements don't take it down.
  const [celebrated, setCelebrated] = useState<string | null>(null);
  useEffect(() => {
    if (line || !winKey) return;
    const timer = setTimeout(() => setCelebrated(winKey), 200);
    return () => clearTimeout(timer);
  }, [line, winKey]);
  const page = pageOf(route);

  return (
    <>
      <SecurityTint />
      <TopBar page={page}>
        {account ? (
          <>
            <span><strong>{balance === null ? "…" : dollars(balance)}</strong> test<span className="wide"> dollars</span></span>
            <button
              className="quiet"
              disabled={busy !== null}
              onClick={() => act("Collecting test dollars", "Collected 1,000 test dollars.", () => collectTestDollars(account))}
            >
              Get more
            </button>
          </>
        ) : (
          <button className="quiet" disabled={busy !== null} onClick={openAccount}>Create a test account</button>
        )}
      </TopBar>
      {page === "markets" && <Ticker {...{ activity, now, me }} markets={world?.markets ?? new Map()} />}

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
        <Suspense fallback={<p className="loading">Loading…</p>}>
          {page === "record" && <RecordView key={route} user={route.slice("record-".length)} me={me} now={now} />}
          {page === "mine" && !world && !loadError && <p className="loading">Loading your bets from Stellar…</p>}
          {page === "mine" && world && <MyBets world={world} {...shared} />}
          {page === "markets" && !world && !loadError && (
            <>
              {!savedAccount() && <Hero busy={busy !== null} onStart={openAccount} />}
              <ArenaLoading />
            </>
          )}
          {page === "markets" && world && <MarketView world={world} route={route} {...shared} />}
        </Suspense>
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

      <Announcer />
      {win && celebrated === winKey && (
        <WinDialog key={winKey} {...win} onClose={() => { sawWin(win.bet); setWins(wins + 1); }} />
      )}
    </>
  );
}
