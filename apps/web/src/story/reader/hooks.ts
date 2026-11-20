import type { Answer } from "@himyc/schema";
import {
  type RefObject,
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { type ApiDataSource, savedAnswers } from "../../data/source";
import { type Columns, columnsFor, NARROW_QUERY } from "./layout";

/** The code font's advance before it is measured (most monospace faces: 0.6em). */
const CH_GUESS = 0.6;
const CODE_PX = 13 * 0.94;
/** left + right border of a diff card */
const CARD_BORDER_PX = 2;

const isNarrow = () => typeof matchMedia === "function" && matchMedia(NARROW_QUERY).matches;

/**
 * Columns of code the pane offers. A hidden probe measures `ch` in the code
 * font and a ResizeObserver watches the pane. Quantized, so only crossing a
 * step of four columns re-renders. Nothing is re-measured while the divider
 * is dragged; call `remeasure` on release.
 */
export function useColumns(
  area: RefObject<HTMLElement | null>,
  probe: RefObject<HTMLElement | null>,
  markRem: number,
  guessPx: () => number,
): { cols: Columns; lineH: number; remeasure: () => void } {
  const [state, setState] = useState(() => ({
    cols: columnsFor(guessPx(), CODE_PX * CH_GUESS, 16, markRem, isNarrow()),
    lineH: CODE_PX * 1.6,
  }));
  const measure = useCallback(() => {
    const a = area.current;
    const p = probe.current;
    if (!a || !p || document.querySelector("[role=separator][data-dragging]")) return;
    const box = p.getBoundingClientRect();
    if (!box.width || !a.clientWidth) return;
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const cols = columnsFor(
      a.clientWidth - CARD_BORDER_PX,
      box.width / 10,
      rem,
      markRem,
      isNarrow(),
    );
    const lineH = Math.round(box.height * 100) / 100;
    setState((s) =>
      s.cols.split === cols.split &&
      s.cols.unified === cols.unified &&
      s.cols.indentScale === cols.indentScale &&
      s.lineH === lineH
        ? s
        : { cols, lineH },
    );
  }, [area, probe, markRem]);
  useLayoutEffect(() => {
    measure();
    const ro = new ResizeObserver(() => measure());
    if (area.current) ro.observe(area.current);
    if (probe.current) ro.observe(probe.current);
    return () => ro.disconnect();
  }, [measure, area, probe]);
  return { ...state, remeasure: measure };
}

/** Blocks drawn on the first render of a step (plus the one holding the open note). */
const FIRST = 6;
/** Blocks drawn per update while the reader nears them. */
const CHUNK = 6;

/**
 * Lazy blocks: a block is drawn when it comes within about 1.5 screens of
 * view, in small transitions so a big step stays responsive. `pinned` blocks
 * are always drawn, and a drawn block stays drawn.
 */
export function useLazyBlocks(
  order: readonly string[],
  pinned: readonly (string | undefined)[],
  root: RefObject<HTMLElement | null>,
  scrollsOwnPane: boolean,
): {
  isMounted: (key: string) => boolean;
  observe: (el: HTMLElement | null) => (() => void) | undefined;
} {
  const [mounted, setMounted] = useState<ReadonlySet<string>>(
    () => new Set([...order.slice(0, FIRST), ...pinned.filter((k): k is string => !!k)]),
  );
  const known = useRef(mounted);
  known.current = mounted;
  const pending = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const io = useRef<IntersectionObserver | null>(null);
  const els = useRef(new Set<HTMLElement>());

  const flush = useCallback(() => {
    if (timer.current !== null) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      const chunk = [...pending.current].filter((k) => !known.current.has(k)).slice(0, CHUNK);
      for (const k of chunk) pending.current.delete(k);
      if (chunk.length)
        startTransition(() =>
          setMounted((m) => {
            const next = new Set(m);
            for (const k of chunk) next.add(k);
            return next;
          }),
        );
      if ([...pending.current].some((k) => !known.current.has(k))) flush();
      else pending.current.clear();
    }, 0);
  }, []);

  useEffect(() => {
    const ob = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          const key = (e.target as HTMLElement).dataset.block;
          ob.unobserve(e.target);
          if (key && !known.current.has(key)) pending.current.add(key);
        }
        flush();
      },
      { root: scrollsOwnPane ? root.current : null, rootMargin: "150% 0px" },
    );
    io.current = ob;
    for (const el of els.current) if (!known.current.has(el.dataset.block ?? "")) ob.observe(el);
    return () => {
      ob.disconnect();
      io.current = null;
    };
  }, [root, scrollsOwnPane, flush]);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  // a pinned block stays drawn after the reader moves on
  const pinnedKey = pinned.join("|");
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by the pinned blocks
  useEffect(() => {
    const add = pinned.filter((k): k is string => !!k && !known.current.has(k));
    if (add.length) setMounted((m) => new Set([...m, ...add]));
  }, [pinnedKey]);

  const observe = useCallback((el: HTMLElement | null) => {
    if (!el) return undefined;
    els.current.add(el);
    if (!known.current.has(el.dataset.block ?? "")) io.current?.observe(el);
    return () => {
      els.current.delete(el);
      io.current?.unobserve(el);
    };
  }, []);

  const isMounted = (key: string) => mounted.has(key) || pinned.includes(key);
  return { isMounted, observe };
}

/**
 * The step's questions and answers, shared by the step's question box and the
 * boxes under its notes. An exported page shows the saved ones.
 */
export function useAnswers(
  api: ApiDataSource,
  storyId: string | null,
  stepId: string,
): [Answer[], (a: Answer) => void] {
  const [answers, setAnswers] = useState<Answer[]>(() => savedAnswers(stepId) ?? []);
  const enabled = !!storyId && api.connected;
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    api
      .answers(storyId!)
      .then((all) => alive && setAnswers(all.filter((a) => a.stepId === stepId)))
      .catch(() => alive && setAnswers([]));
    return () => {
      alive = false;
    };
  }, [api, storyId, stepId, enabled]);
  const add = useCallback((a: Answer) => setAnswers((x) => [...x, a]), []);
  return [answers, add];
}
