/**
 * Scrolls a link's target into place and keeps it there while the page
 * settles (Epic 11 deep links): files above it may still render (their
 * height is estimated until then, D11.5), fonts may arrive, highlighting may
 * land. Each frame the target's position is checked and, when it drifted,
 * corrected — until it has held still for a few frames, a time limit
 * passes, or the reader scrolls on their own. Returns a cancel.
 *
 * "start": the element's top just below the sticky top bar (its
 * `scroll-margin-top`); "center": the middle of the viewport.
 */
export function land(
  find: () => HTMLElement | null,
  align: "start" | "center",
  { maxMs = 2000, stillFrames = 6 } = {},
): () => void {
  let frame = 0;
  let still = 0;
  let done = false;
  /** Where the browser put the element last time (viewport px). */
  let placed: number | null = null;
  const started = performance.now();
  const stop = () => {
    done = true;
    cancelAnimationFrame(frame);
    for (const t of INPUTS) removeEventListener(t, stop, true);
  };
  // the reader takes over: never fight their scrolling
  for (const t of INPUTS) addEventListener(t, stop, { capture: true, passive: true });

  const step = () => {
    if (done) return;
    const el = find();
    if (el) {
      const top = el.getBoundingClientRect().top;
      if (placed === null || Math.abs(top - placed) > 2) {
        el.scrollIntoView({ block: align, behavior: "instant" });
        placed = el.getBoundingClientRect().top;
        still = 0;
      } else still++;
    }
    if (still >= stillFrames || performance.now() - started > maxMs) stop();
    else frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
  return stop;
}

const INPUTS = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
