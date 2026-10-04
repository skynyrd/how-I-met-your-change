import { useCallback, useEffect, useState } from "react";

/** The reader's choice, remembered in this browser. */
export const WRAP_KEY = "himyc-diff-wrap";

/** Below this window width long lines wrap unless the reader chose otherwise. */
export const WRAP_BELOW_PX = 1600;

/** The stored choice ("on" / "off"), or the default for a window this wide. */
export function initialWrap(stored: string | null, width: number): boolean {
  if (stored === "on") return true;
  if (stored === "off") return false;
  return width < WRAP_BELOW_PX;
}

function readStored(): string | null {
  try {
    return localStorage.getItem(WRAP_KEY);
  } catch {
    return null;
  }
}

/** Wrap long lines on the Diff page? On by default below 1600 px; remembered. */
export function useWrapLines(): [boolean, (wrap: boolean) => void] {
  const [wrap, setWrapState] = useState(() =>
    initialWrap(readStored(), typeof innerWidth === "number" ? innerWidth : WRAP_BELOW_PX),
  );
  const setWrap = useCallback((next: boolean) => {
    setWrapState(next);
    try {
      localStorage.setItem(WRAP_KEY, next ? "on" : "off");
    } catch {
      // private mode: the choice lasts for this page
    }
  }, []);
  return [wrap, setWrap];
}

const NARROW = "(max-width: 700px)";

/** A phone-sized window (the Diff page's narrow layout). */
export function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(
    () => typeof matchMedia === "function" && matchMedia(NARROW).matches,
  );
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const q = matchMedia(NARROW);
    const on = () => setNarrow(q.matches);
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  return narrow;
}
