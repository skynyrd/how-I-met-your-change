/**
 * "Tell me once this element comes near the viewport" (D11.5): one shared
 * IntersectionObserver for every hunk on the Diff page, so a diff of
 * hundreds of files highlights only what the reader is about to see.
 */

/** How far outside the viewport counts as near. */
const MARGIN = "800px 0px";

const waiting = new Map<Element, () => void>();
let observer: IntersectionObserver | null = null;

function shared(): IntersectionObserver {
  observer ??= new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const done = waiting.get(e.target);
        waiting.delete(e.target);
        observer?.unobserve(e.target);
        done?.();
      }
    },
    { rootMargin: MARGIN },
  );
  return observer;
}

/** Calls `near` once `el` is within the margin of the viewport; returns a cancel. */
export function whenNear(el: Element, near: () => void): () => void {
  if (typeof IntersectionObserver === "undefined") {
    near();
    return () => {};
  }
  waiting.set(el, near);
  shared().observe(el);
  return () => {
    if (!waiting.delete(el)) return;
    observer?.unobserve(el);
  };
}
