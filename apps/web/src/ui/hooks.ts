import { useEffect, useState } from "react";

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

export function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      return localStorage.getItem("himyc-theme") || "system";
    } catch {
      return "system";
    }
  });
  useEffect(() => {
    const root = document.documentElement;
    if (theme === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", theme);
    try {
      localStorage.setItem("himyc-theme", theme);
    } catch {}
  }, [theme]);
  return [theme, setTheme];
}
