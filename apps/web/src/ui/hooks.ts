import { useEffect, useRef, useState } from "react";
import { THEMES, themeFamilies } from "../design/themes";

const APP_NAME = "How I Met Your Change";

/** The tab's title: "<what this page is> — How I Met Your Change", or the name alone. */
export function usePageTitle(title: string | null | undefined) {
  useEffect(() => {
    document.title = title ? `${title} — ${APP_NAME}` : APP_NAME;
  }, [title]);
}

export function useMedia(query: string): boolean {
  const [match, setMatch] = useState(() => globalThis.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    const mq = matchMedia(query);
    const on = () => setMatch(mq.matches);
    mq.addEventListener("change", on);
    on();
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return match;
}

/**
 * The step currently crossing the reading line (≈ 40% from the top).
 * Uses IntersectionObserver; never hijacks scrolling (D9 risks).
 */
export function useActiveStep(ids: string[]): string | null {
  const [active, setActive] = useState<string | null>(ids[0] ?? null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-observe when the set of steps changes, not when the array identity does
  useEffect(() => {
    const visible = new Map<string, number>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const id = (e.target as HTMLElement).dataset.step!;
          if (e.isIntersecting) visible.set(id, e.boundingClientRect.top);
          else visible.delete(id);
        }
        if (visible.size) {
          // the lowest step that has reached the reading line wins
          const [id] = [...visible.entries()].sort((a, b) => b[1] - a[1])[0]!;
          setActive(id);
        }
      },
      { rootMargin: "-38% 0px -52% 0px", threshold: 0 },
    );
    for (const el of document.querySelectorAll<HTMLElement>("[data-step]")) io.observe(el);
    return () => io.disconnect();
  }, [ids.join("|")]);
  return active;
}

/** "system" follows the OS between Paper and Ink; anything else is a theme id (design/themes.ts). */
export type Theme = string;

interface ThemeSetup {
  /** Where the choice is kept (localStorage). */
  key: string;
  /** The theme when nothing was chosen yet. */
  initial: Theme;
  /** The themes to offer; null: all of them. */
  offer: Theme[] | null;
}

let setup: ThemeSetup = { key: "himyc-theme", initial: "system", offer: null };

/**
 * Where the theme choice lives and what is offered. The live reader keeps
 * the defaults; an offline page keeps its own choice per story (every
 * file:// page shares one storage) and offers only the themes its fonts can show.
 */
export function configureTheme(s: Partial<ThemeSetup>) {
  setup = { ...setup, ...s };
}

/** The themes the theme menu offers; null: all of them. */
export function offeredThemes(): Theme[] | null {
  return setup.offer;
}

/** The theme chosen before (or the configured default), if it's one on offer. */
export function savedTheme(): Theme {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(setup.key);
  } catch {}
  const ok = (t: string) =>
    (t === "system" || THEMES.some((x) => x.id === t)) && (!setup.offer || setup.offer.includes(t));
  return saved && ok(saved) ? saved : setup.initial;
}

/** Puts a theme on the page now. */
export function applyTheme(theme: Theme) {
  const root = document.documentElement;
  if (theme === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", theme);
}

/** How long a theme switch waits for the new theme's fonts before it shows anyway. */
const FONT_WAIT_MS = 300;
const FACES = ["", "500 ", "600 ", "700 ", "italic "];

/**
 * Loads a theme's three fonts (or gives up after a moment), so the switch
 * lays the page out once in its final fonts instead of once per font.
 */
export function themeFontsReady(theme: Theme, wait = FONT_WAIT_MS): Promise<void> {
  const id =
    theme === "system"
      ? matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light"
      : theme;
  const def = THEMES.find((t) => t.id === id);
  if (!def || typeof document === "undefined" || !document.fonts?.load) return Promise.resolve();
  // the faces the page sets text in: body, headlines (500), bold, italic (em, comments);
  // a weight a font doesn't have loads its nearest face, nothing more
  const loads = themeFamilies(def).flatMap((f) =>
    FACES.map((face) => document.fonts.load(`${face}16px "${f}"`)),
  );
  return Promise.race([
    Promise.allSettled(loads).then(() => undefined),
    new Promise<void>((r) => setTimeout(r, wait)),
  ]);
}

export function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, setThemeState] = useState<Theme>(savedTheme);
  /** The first render applies at once; switches wait for their fonts. */
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      applyTheme(theme);
      return;
    }
    let current = true;
    void themeFontsReady(theme).then(() => current && applyTheme(theme));
    return () => {
      current = false;
    };
  }, [theme]);
  const setTheme = (t: Theme) => {
    try {
      localStorage.setItem(setup.key, t);
    } catch {}
    setThemeState(t);
  };
  return [theme, setTheme];
}
