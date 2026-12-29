import type { ReactNode } from "react";
import { setMusic, setSound, useMusicOn, useSoundOn } from "./audio";
import { Logo } from "./Envelope";
import { sfx } from "./sfx";
import "./music";

export type Page = "markets" | "mine" | "record" | "video";

/** `#mine`, `#video`, `#record-<account>`, or markets: one, all, or all on a currency. */
export const pageOf = (route: string): Page =>
  route === "mine" || route === "video" ? route : route.startsWith("record-") ? "record" : "markets";

/** The number in `#market-<number>`, or null for the board. */
export const marketIn = (route: string): number | null => {
  const id = /^market-(\d+)$/.exec(route)?.[1];
  return id === undefined ? null : Number(id);
};

/** The header, which is the same before and after the app has loaded. */
export function TopBar({ page, children }: { page: Page; children?: ReactNode }) {
  return (
    <header className="bar">
      <a className="name" href="#"><Logo /> fx-markets</a>
      <nav className="sections" aria-label="Main">
        <a href="#" aria-current={page === "markets" ? "page" : undefined}>Markets</a>
        <a href="#mine" aria-current={page === "mine" ? "page" : undefined}>My bets</a>
        <a href="#video" aria-current={page === "video" ? "page" : undefined}>Video</a>
      </nav>
      <Sound />
      <div className="purse">{children}</div>
    </header>
  );
}

function Sound() {
  const sound = useSoundOn();
  const music = useMusicOn();
  return (
    <div className="sound">
      <button className="quiet" aria-pressed={sound} onClick={() => { setSound(!sound); if (!sound) setTimeout(sfx.on, 120); }}>
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M2 7h4l5-5v16l-5-5H2Z" />
          <path className="waves" d={sound ? "M14 6q3 4 0 8M16.500 3.500q5 6.500 0 13" : "M14 7l5 6M19 7l-5 6"} />
        </svg>
        Sound {sound ? "on" : "off"}
      </button>
      {sound && <button className="quiet" aria-pressed={music} onClick={() => setMusic(!music)}>Music {music ? "on" : "off"}</button>}
    </div>
  );
}
