import {
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import styles from "./StoryStepper.module.css";

const MIN_PX = 272;
const MAX = 0.62;
/**
 * Above this many code lines a live resize re-wraps too much text per frame
 * (hundreds of ms on a big step): the divider then moves alone while dragged
 * or stepped with the keys, and the panes follow on release.
 */
const LIVE_MAX_LINES = 1200;
/** Keyboard resizing commits this long after the last key. */
const KEY_COMMIT_MS = 250;

/**
 * The divider between the explanation and the code: drag it, or focus it and
 * use the arrow keys (Shift for bigger steps, Home/End for the limits);
 * double-click resets. `value` is the explanation's share of the width.
 * While it moves it carries `data-dragging`: the code pane decides its diff
 * layout again only once it is let go.
 */
export function Divider({
  panes,
  value,
  onChange,
  controls,
  lines,
}: {
  panes: RefObject<HTMLElement | null>;
  value: number | null;
  onChange: (v: number | null) => void;
  controls: string;
  /** Lines of code in the step (a big step resizes as a guide). */
  lines: number;
}) {
  const [now, setNow] = useState(value ?? 0.3);
  const [min, setMin] = useState(0.2);
  const keys = useRef<{ from: number; f: number; timer: ReturnType<typeof setTimeout> } | null>(
    null,
  );
  const sep = useRef<HTMLDivElement>(null);
  const live = lines <= LIVE_MAX_LINES;
  const total = () => panes.current?.getBoundingClientRect().width || 1;
  const textWidth = () =>
    panes.current?.querySelector(`#${CSS.escape(controls)}`)?.getBoundingClientRect().width ?? 0;
  const clamp = (f: number) => Math.min(MAX, Math.max(MIN_PX / total(), f));
  const show = (f: number) => {
    panes.current?.style.setProperty("--explain-w", `${(f * 100).toFixed(2)}%`);
    setNow(f);
  };
  const guide = (el: HTMLElement, f: number, from: number) => {
    el.style.transform = `translateX(${(f * total() - from).toFixed(1)}px)`;
    setNow(f);
  };

  // the width comes from CSS (which also clamps a remembered one): measure it,
  // again whenever the window (and so the panes) changes size
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure when the stored value changes
  useEffect(() => {
    const el = panes.current;
    if (!el) return;
    const measure = () => {
      if (sep.current?.dataset.dragging !== undefined) return;
      setNow(textWidth() / total());
      setMin(Math.min(MAX, MIN_PX / total()));
    };
    const raf = requestAnimationFrame(measure);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [value]);
  useEffect(() => () => clearTimeout(keys.current?.timer), []);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget;
    const x0 = e.clientX;
    const w0 = textWidth();
    let f = w0 / total();
    el.setPointerCapture(e.pointerId);
    el.dataset.dragging = live ? "" : "guide";
    const move = (ev: globalThis.PointerEvent) => {
      f = clamp((w0 + ev.clientX - x0) / total());
      if (live) show(f);
      else guide(el, f, w0);
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      delete el.dataset.dragging;
      el.style.removeProperty("transform");
      if (!live) show(f);
      onChange(f);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 0.08 : 0.02;
    const pending = keys.current;
    const cur = pending ? pending.f : textWidth() / total();
    const next =
      e.key === "ArrowLeft" || e.key === "ArrowDown"
        ? cur - step
        : e.key === "ArrowRight" || e.key === "ArrowUp"
          ? cur + step
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? 1
              : null;
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation(); // the arrows also walk the notes elsewhere on the page
    const el = e.currentTarget;
    const f = clamp(next);
    const from = pending?.from ?? textWidth();
    clearTimeout(pending?.timer);
    el.dataset.dragging = live ? "" : "guide";
    if (live) show(f);
    else guide(el, f, from);
    keys.current = {
      from,
      f,
      timer: setTimeout(() => {
        keys.current = null;
        delete el.dataset.dragging;
        el.style.removeProperty("transform");
        if (!live) show(f);
        onChange(f);
      }, KEY_COMMIT_MS),
    };
  };

  const pct = Math.round(now * 100);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a focusable, resizing separator (WAI-ARIA window splitter); <hr> cannot take focus or a value
    <div
      ref={sep}
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-controls={controls}
      aria-label="Resize the explanation and the code"
      aria-valuenow={pct}
      aria-valuemin={Math.round(min * 100)}
      aria-valuemax={Math.round(MAX * 100)}
      aria-valuetext={`Explanation ${pct}% of the width`}
      title="Drag to resize · double-click to reset"
      className={styles.divider}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onDoubleClick={() => {
        panes.current?.style.removeProperty("--explain-w");
        onChange(null);
      }}
    />
  );
}
