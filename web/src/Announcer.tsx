// Words that slam onto the screen at big moments. Only call `announce` for something that has
// happened: the chain says so, or the clock the contract goes by.
import type { Place } from "@fx-markets/client";
import { useEffect, useRef, useSyncExternalStore } from "react";

export interface Line {
  id: number;
  text: string;
  sub?: string;
  tone: "wax" | Place;
}

const SHOWN_MS = 1700;
let line: Line | null = null;
let count = 0;
let timer: ReturnType<typeof setTimeout>;
const listeners = new Set<() => void>();
const set = (l: Line | null) => { line = l; listeners.forEach((f) => f()); };

export function announce(text: string, { sub, tone = "wax" }: { sub?: string; tone?: Line["tone"] } = {}) {
  set({ id: ++count, text, sub, tone });
  clearTimeout(timer);
  timer = setTimeout(() => set(null), SHOWN_MS);
}

export const useLine = () => useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f); }; }, () => line);

/** A popover, because only that can be drawn over an open dialog. It never takes a click. */
export function Announcer() {
  const line = useLine();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.hidePopover?.();
    if (line) box.current?.showPopover?.();
  }, [line]);
  return (
    <div ref={box} popover="manual" className="announcer" role="status">
      {line && (
        <div key={line.id} className={`announce ${line.tone}`}>
          <strong>{line.text}</strong>
          {line.sub && <span>{line.sub}</span>}
        </div>
      )}
    </div>
  );
}
