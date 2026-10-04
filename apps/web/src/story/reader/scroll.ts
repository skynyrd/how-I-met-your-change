/**
 * Scrolling the code to a line (DOM helpers). In the two-pane layout the
 * code pane scrolls; in one column the page does. The reader's own
 * scrolling is told apart from ours: `reveal` records where it left the
 * scroller, so "next" can follow the reader when they have moved on.
 */

export const motionAllowed = () => !matchMedia("(prefers-reduced-motion: reduce)").matches;

const page = () => document.scrollingElement as HTMLElement;

/** What scrolls to show `el`: its pane when the pane scrolls, else the page. */
export function scrollerOf(el: Element): HTMLElement {
  const pane = el.closest<HTMLElement>("[data-pane]");
  if (
    pane &&
    pane.scrollHeight > pane.clientHeight + 1 &&
    getComputedStyle(pane).overflowY !== "visible"
  )
    return pane;
  return page();
}

const isPage = (s: HTMLElement) => s === page();
const sticky = (el: Element | null): el is HTMLElement =>
  !!el && getComputedStyle(el).position === "sticky";

/**
 * The part of a scroller the reader can see, in viewport coordinates: below
 * the bars stuck over it (the top bar and stepper over the page; the pane
 * head and a file header in a pane), above a stuck pager.
 */
export function visibleBand(scroller: HTMLElement, el?: Element): { top: number; bottom: number } {
  if (isPage(scroller)) {
    let top = 0;
    const bars = [document.querySelector("header"), document.querySelector("[data-stuck='top']")];
    for (const b of bars) if (sticky(b)) top = Math.max(top, b.getBoundingClientRect().bottom);
    const pager = document.querySelector("[data-stuck='bottom']");
    const bottom = sticky(pager) ? pager.getBoundingClientRect().top : innerHeight;
    return { top, bottom };
  }
  const r = scroller.getBoundingClientRect();
  const head = scroller.querySelector<HTMLElement>("[data-pane-head]");
  const fileHead = el?.closest("figure")?.querySelector<HTMLElement>("[data-block-head]");
  const stuck = (head?.offsetHeight ?? 0) + (sticky(fileHead ?? null) ? fileHead!.offsetHeight : 0);
  return { top: r.top + stuck, bottom: r.top + scroller.clientHeight };
}

/** A glide in progress is ours for this long. */
const GLIDE_MS = 900;
const revealedAt = new WeakMap<HTMLElement, { top: number; until: number }>();

/** Where our own scrolling left the scroller (the reader's scrolling is measured from here). */
export function markRevealed(scroller: HTMLElement, top = scroller.scrollTop, glide = false) {
  const max = scroller.scrollHeight - (isPage(scroller) ? innerHeight : scroller.clientHeight);
  revealedAt.set(scroller, {
    top: Math.max(0, Math.min(top, max)),
    until: glide ? performance.now() + GLIDE_MS : 0,
  });
}

/** True when the reader scrolled more than half a screen since our last reveal. */
export function scrolledAway(scroller: HTMLElement): boolean {
  const at = revealedAt.get(scroller);
  if (at && performance.now() < at.until) return false; // still gliding to our own target
  const h = isPage(scroller) ? innerHeight : scroller.clientHeight;
  return Math.abs(scroller.scrollTop - (at?.top ?? 0)) > h / 2;
}

/** The scroll position that shows `el` well (null: it is in view and `ifNeeded`). */
function targetFor(el: HTMLElement, scroller: HTMLElement, ifNeeded: boolean): number | null {
  const band = visibleBand(scroller, el);
  const row = el.closest("[data-row]") ?? el;
  const next = row.nextElementSibling;
  const last = next?.hasAttribute("data-callout-row") ? next : el;
  const top = el.getBoundingClientRect().top;
  const bottom = last.getBoundingClientRect().bottom;
  if (ifNeeded && top >= band.top && bottom <= band.bottom) return null;
  const h = band.bottom - band.top;
  // about a quarter down; the open note under the line fits; the line is never under the bars
  let delta = top - (band.top + Math.max(32, h * 0.28));
  delta = Math.max(delta, bottom - band.bottom + 16);
  delta = Math.min(delta, top - band.top - 8);
  return Math.max(0, scroller.scrollTop + delta);
}

/**
 * Scrolls to show `el`: a quarter down the visible part, the open note under
 * it in view when it fits. A far target is reached at once (and re-measured
 * while the blocks around it take their real size); a near one glides, when
 * motion is allowed. `ifNeeded`: only when it is not in view, and never the
 * page.
 */
export function reveal(el: HTMLElement, { ifNeeded = false, smooth = true } = {}) {
  const scroller = scrollerOf(el);
  if (ifNeeded && isPage(scroller)) return;
  const target = targetFor(el, scroller, ifNeeded);
  if (target === null) {
    markRevealed(scroller);
    return;
  }
  const view = isPage(scroller) ? innerHeight : scroller.clientHeight;
  const far = Math.abs(target - scroller.scrollTop) > 2 * view;
  const glide = smooth && !far && motionAllowed();
  scroller.scrollTo({ top: target, behavior: glide ? "smooth" : "instant" });
  markRevealed(scroller, target, glide);
  if (!glide) settle(el, scroller);
}

/** After a jump: follow the line for a few frames while estimated sizes become real ones. */
function settle(el: HTMLElement, scroller: HTMLElement) {
  let last = el.getBoundingClientRect().top;
  let frames = 0;
  const tick = () => {
    if (!el.isConnected) return;
    const now = el.getBoundingClientRect().top;
    if (Math.abs(now - last) < 4 && frames > 0) return;
    last = now;
    const target = targetFor(el, scroller, false);
    if (target !== null && Math.abs(target - scroller.scrollTop) >= 4) {
      scroller.scrollTo({ top: target, behavior: "instant" });
      markRevealed(scroller, target);
      last = el.getBoundingClientRect().top;
    }
    if (++frames < 8) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/**
 * After the reader scrolled away: the note to open next — going forward,
 * the first whose line is in view; going back, the last one in view. When
 * no note is in view and the reader is between two notes, the next one
 * below (forward) or above (back). Above or below all of the notes (the
 * explanation above the code on a phone, say) it is null: the walkthrough
 * goes on from its own place, it never starts over. `at(n)` finds a note's
 * line (or its block while the block is not drawn yet).
 */
export function noteInView(
  scroller: HTMLElement,
  dir: "forward" | "back",
  notes: readonly number[],
  at: (n: number) => Element | null,
): number | null {
  const band = visibleBand(scroller);
  let { top } = band;
  const { bottom } = band;
  // in a pane, the file header stuck at its top covers code too
  if (!isPage(scroller)) {
    const x = scroller.getBoundingClientRect().left + scroller.clientWidth / 2;
    const head = document
      .elementsFromPoint(x, top + 2)
      .find((e) => e.closest("[data-block-head]"))
      ?.closest<HTMLElement>("[data-block-head]");
    if (head) top = Math.max(top, head.getBoundingClientRect().bottom);
  }
  const ys: [number, number][] = [];
  for (const n of notes) {
    const y = at(n)?.getBoundingClientRect().top;
    if (y !== undefined) ys.push([n, y]);
  }
  return pickInView(ys, dir, top, bottom);
}

/**
 * The choice `noteInView` makes (pure): `ys` are notes with their lines' tops,
 * in reading order; `top` and `bottom` bound what the reader sees.
 */
export function pickInView(
  ys: readonly (readonly [number, number])[],
  dir: "forward" | "back",
  top: number,
  bottom: number,
): number | null {
  const seen = ys.filter(([, y]) => y >= top && y < bottom);
  if (seen.length) return (dir === "forward" ? seen[0] : seen.at(-1))![0];
  const above = ys.filter(([, y]) => y < top);
  const below = ys.filter(([, y]) => y >= bottom);
  if (!above.length || !below.length) return null;
  return (dir === "forward" ? below[0] : above.at(-1))![0];
}
