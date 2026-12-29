import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { balanceOf, collectTestDollars, fund } from "./account";
import { type Activity, loadActivity } from "./activity";
import { MAINNET_ORACLES, MARKETS, MIRROR, contractUrl, mainnetUrl, txUrl } from "./config";
import { Ticker } from "./ActivityFeed";
import { Announcer, useLine } from "./Announcer";
import { Board } from "./Board";
import { SecurityTint } from "./Envelope";
import { explain } from "./errors";
import { dollars } from "./format";
import { type World, isBusy, loadWorld, withHistory } from "./market";
import { MarketView } from "./MarketView";
import { type History, loadHistory } from "./rates";
import { sawWin, unseenWin } from "./picks";
import { startLabel } from "./phone";
import { shorten } from "./Pool";
import { MarketsLoading, early } from "./Splash";
import { TopBar, marketIn, pageOf } from "./TopBar";
import { Video } from "./Video";
import { type Wallet, WalletError, connectWallet, disconnectWallet, knownWallet, testAccount, watchWallet } from "./wallet";
import { WalletDialog } from "./WalletDialog";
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
 * unless `done` is null, for callers that show it themselves.
 */
export type Act = (progress: string, done: string | null, action: () => Promise<{ hash: string }>) => Promise<void>;

export interface ViewProps {
  world: World;
  history: History | null;
  activity: Activity[];
  account: Wallet | null;
  /** Test dollars. Null if the account can't hold them yet, undefined until we know. */
  balance: bigint | null | undefined;
  busy: boolean;
  now: number;
  act: Act;
  /** Connect a wallet, and give it test dollars if it has none. */
  connect: () => void;
  /** The same, with a test account kept in this browser instead of a wallet. */
  tryIt: () => void;
  refresh: () => Promise<void>;
}

const screenOf = (route: string) => (pageOf(route) !== "markets" ? pageOf(route) : marketIn(route) === null ? "board" : "market");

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
  const [account, setAccount] = useState<Wallet | null>(null);
  const [balance, setBalance] = useState<bigint | null>();
  const [walletDialog, setWalletDialog] = useState<"missing" | "network" | "account" | null>(null);
  const [loaded, setLoaded] = useState<World | null>(null);
  const [history, setHistory] = useState<History | null>(null); // null until the first try
  const [activity, setActivity] = useState<Activity[]>([]);
  const now = useNow();
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null); // what is running; "" if it shows its own progress
  const [notice, setNotice] = useState<Notice | null>(null);
  const [wins, setWins] = useState(0); // wins shown since the page opened
  const me = account?.publicKey() ?? null;
  const world = useMemo(() => {
    if (!loaded) return null;
    const mine = loaded.mine.filter((b) => b.user === me); // it may have loaded for the account before this one
    return { ...withHistory(loaded, history ?? {}), mine };
  }, [loaded, history, me]);

  const refresh = useCallback(async () => {
    // The chart and the feed are extras: the app works without them.
    loadHistory().then(setHistory, () => setHistory((h) => h ?? {}));
    loadActivity().then(setActivity, () => {});
    try {
      const [w, b] = await Promise.all([loadWorld(me), me ? balanceOf(me) : undefined]);
      setLoaded(w);
      setBalance(b);
      setLoadError(null);
    } catch (e) {
      setLoadError(explain(e));
    }
  }, [me]);

  // A new screen starts at its top, except the board, which is where you left it for a market.
  const boardAt = useRef(0);
  const scrollGoal = useRef<number | null>(null);
  useEffect(() => {
    const onHash = (e: HashChangeEvent) => {
      const [from, to] = [new URL(e.oldURL).hash.slice(1), location.hash.slice(1)].map(screenOf);
      if (from === "board" && to === "market") boardAt.current = scrollY;
      if (from !== to) scrollGoal.current = from === "market" && to === "board" ? boardAt.current : 0;
      setRoute(location.hash.slice(1));
      setNotice(null);
    };
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, []);
  useLayoutEffect(() => {
    if (scrollGoal.current !== null) scrollTo(0, scrollGoal.current);
    scrollGoal.current = null;
  }, [route]);

  useEffect(() => {
    knownWallet().then((w) => w && setAccount(w), () => {});
  }, []);
  useEffect(() => (account?.asks ? watchWallet(account.publicKey(), switchTo) : undefined), [account]);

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
    setBusy(done ? progress : "");
    setNotice(null);
    try {
      const { hash } = await action();
      if (done) setNotice({ text: done, hash });
    } catch (e) {
      if (done) setNotice({ text: explain(e), bad: true });
    }
    await refresh();
    setBusy(null);
  };

  const switchTo = (w: Wallet | null) => {
    setAccount(w);
    setBalance(undefined);
  };

  const start = async (progress: string, open: () => Wallet | Promise<Wallet>) => {
    setNotice(null);
    setWalletDialog(null);
    setBusy(progress);
    try {
      const wallet = await open();
      if (wallet !== account) switchTo(wallet);
      await fund(wallet, setBusy);
      setBalance(await balanceOf(wallet.publicKey()));
      setNotice({ text: `Your ${wallet.asks ? "wallet is connected" : "test account is ready"}, with test dollars to bet.` });
    } catch (e) {
      if (e instanceof WalletError && (e.reason === "missing" || e.reason === "network")) setWalletDialog(e.reason);
      else setNotice({ text: explain(e), bad: true });
    }
    setBusy(null);
  };

  const connectVarial = () => start("Connecting to Varial", connectWallet);
  const connect = () => (account ? start("Checking your account", () => account) : connectVarial());
  const tryIt = () => start("Opening a test account", testAccount);

  const disconnect = () => {
    setWalletDialog(null);
    switchTo(null);
    disconnectWallet(account!).catch(() => {});
  };

  // Pressed on the first screen, before any of this had loaded.
  useEffect(() => {
    if (!early.connect) return;
    early.connect = false;
    connect();
  }, []);

  const line = useLine();
  const shared = { account, balance, busy: busy !== null, act, connect, tryIt, refresh, now, history, activity };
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
  const marketId = marketIn(route);

  return (
    <>
      <SecurityTint />
      <TopBar page={page}>
        {account ? (
          <button className="quiet wallet" aria-label="Your account" onClick={() => setWalletDialog("account")}>
            {balance !== undefined && <strong>{dollars(balance ?? 0n)}</strong>}{" "}
            <span className={balance === undefined ? undefined : "wide"}>{shorten(account.publicKey())}</span>
          </button>
        ) : (
          <button className="quiet" disabled={busy !== null} onClick={connect}>{startLabel()}</button>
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
          {page === "video" && <Video />}
          {page === "mine" && !world && !loadError && <p className="loading">Loading your bets from Stellar…</p>}
          {page === "mine" && world && <MyBets world={world} {...shared} />}
          {page === "markets" && !world && !loadError && <MarketsLoading route={route} />}
          {page === "markets" && world && (marketId === null
            ? <Board world={world} route={route} {...shared} />
            : <MarketView world={world} id={marketId} {...shared} />)}
        </Suspense>
      </main>

      <footer>
        <p>
          This runs on Stellar's test network with test money. With Varial, your wallet signs every transaction and this page never sees your keys. A test account's key is kept in this browser. Stakes and accounts are public; only the pick is hidden, until betting closes.
        </p>
        <p>
          Settlement prices are Reflector's mainnet prices, copied to testnet by our relayer. Check it yourself:{" "}
          <a href={contractUrl(MARKETS)}>the markets contract</a>,{" "}
          <a href={contractUrl(MIRROR)}>the price copy it settles on</a>, and
          the Reflector feeds on mainnet it is copied from, for <a href={mainnetUrl(MAINNET_ORACLES.oracle)}>currencies</a> and <a href={mainnetUrl(MAINNET_ORACLES.cryptoOracle)}>crypto</a>.
        </p>
      </footer>

      <Announcer />
      {walletDialog && (
        <WalletDialog
          key={walletDialog} show={walletDialog} {...{ account, balance, connect, connectVarial, tryIt, disconnect }}
          busy={busy !== null} onClose={() => setWalletDialog(null)}
          collect={() => { setWalletDialog(null); act(account!.asks ? "Approve in Varial, to collect 1,000 test dollars" : "Collecting 1,000 test dollars", "Collected 1,000 test dollars.", () => collectTestDollars(account!)); }}
        />
      )}
      {win && celebrated === winKey && (
        <WinDialog key={winKey} {...win} onClose={() => { sawWin(win.bet); setWins(wins + 1); }} />
      )}
    </>
  );
}
