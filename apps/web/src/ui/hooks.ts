import { useEffect, useState, useSyncExternalStore } from "react";
import { THEMES } from "../design/themes";

const APP_NAME = "How I Met Your Change";

export function usePageTitle(title: string | null | undefined) {
  useEffect(() => {
    document.title = title ? `${title} · ${APP_NAME}` : APP_NAME;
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

/** The step crossing the reading line, about 40% from the top. Never hijacks scrolling. */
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

/** "system" follows the OS; otherwise a theme id from design/themes.ts. */
export type Theme = string;

interface ThemeSetup {
  /** localStorage key */
  key: string;
  initial: Theme;
  /** null: all of them */
  offer: Theme[] | null;
}

let setup: ThemeSetup = { key: "himyc-theme", initial: "system", offer: null };

/** An offline page keeps its own choice per story, since every file:// page shares one storage. */
export function configureTheme(s: Partial<ThemeSetup>) {
  setup = { ...setup, ...s };
  current = null;
}

export function offeredThemes(): Theme[] | null {
  return setup.offer;
}

export function savedTheme(): Theme {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(setup.key);
  } catch {}
  const ok = (t: string) =>
    (t === "system" || THEMES.some((x) => x.id === t)) && (!setup.offer || setup.offer.includes(t));
  return saved && ok(saved) ? saved : setup.initial;
}

/** Mantine follows via AppProviders. */
export function applyTheme(theme: Theme) {
  const root = document.documentElement;
  if (theme === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", theme);
}

let current: Theme | null = null;
const listeners = new Set<() => void>();
const readTheme = () => {
  if (current === null) current = savedTheme();
  return current;
};
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export function setTheme(t: Theme) {
  try {
    localStorage.setItem(setup.key, t);
  } catch {}
  current = t;
  applyTheme(t);
  for (const fn of listeners) fn();
}

export function useTheme(): [Theme, (t: Theme) => void] {
  const theme = useSyncExternalStore(subscribe, readTheme, () => setup.initial);
  return [theme, setTheme];
}

export function useResolvedScheme(): "light" | "dark" {
  const [theme] = useTheme();
  const osDark = useMedia("(prefers-color-scheme: dark)");
  if (theme === "system") return osDark ? "dark" : "light";
  return THEMES.find((t) => t.id === theme)?.dark ? "dark" : "light";
}
