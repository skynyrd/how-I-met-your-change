import {
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
  useLayoutEffect,
  useState,
} from "react";
import styles from "./StoryStepper.module.css";

const MIN_PX = 272;
const MAX = 0.62;
/**
 * Above this many code lines a live resize re-wraps too much text per frame
 * (hundreds of ms on a big step): the divider then moves alone while dragged
 * and the panes follow on release.
 */
const LIVE_MAX_LINES = 1200;

/**
 * The divider between the explanation and the code: drag it, or focus it and
 * use the arrow keys (Shift for bigger steps, Home/End for the limits);
 * double-click resets. `value` is the explanation's share of the width.
 */
export function Divider({
  panes,
  value,
  onChange,
  controls,
}: {
  panes: RefObject<HTMLElement | null>;
  value: number | null;
  onChange: (v: number | null) => void;
  controls: string;
}) {
  const [now, setNow] = useState(value ?? 0.3);
  const [min, setMin] = useState(0.2);
  const total = () => panes.current?.getBoundingClientRect().width || 1;
  const textWidth = () =>
    panes.current?.querySelector(`#${controls}`)?.getBoundingClientRect().width ?? 0;
  const clamp = (f: number) => Math.min(MAX, Math.max(MIN_PX / total(), f));
  const show = (f: number) => {
    panes.current?.style.setProperty("--explain-w", `${(f * 100).toFixed(2)}%`);
    setNow(f);
  };
  // the width comes from CSS (which also clamps a remembered one): measure it
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure when the stored value changes
  useLayoutEffect(() => {
    setNow(textWidth() / total());
    setMin(Math.min(MAX, MIN_PX / total()));
  }, [value]);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget;
    const x0 = e.clientX;
    const w0 = textWidth();
    const live = (panes.current?.querySelectorAll("[data-line]").length ?? 0) <= LIVE_MAX_LINES;
    let f = w0 / total();
    el.setPointerCapture(e.pointerId);
    el.dataset.dragging = live ? "" : "guide";
    const move = (ev: globalThis.PointerEvent) => {
      f = clamp((w0 + ev.clientX - x0) / total());
      if (live) show(f);
      else {
        el.style.transform = `translateX(${(f * total() - w0).toFixed(1)}px)`;
        setNow(f);
      }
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
    const cur = textWidth() / total();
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
    const f = clamp(next);
    show(f);
    onChange(f);
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: a focusable, resizing separator (WAI-ARIA window splitter); <hr> cannot take focus or a value
    <div
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-controls={controls}
      aria-label="Resize the explanation and the code"
      aria-valuenow={Math.round(now * 100)}
      aria-valuemin={Math.round(min * 100)}
      aria-valuemax={Math.round(MAX * 100)}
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
