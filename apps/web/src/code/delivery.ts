/**
 * Hands results to many waiting views a few per frame (D11.1). A step can
 * hold hundreds of blocks; committing all their tokens at once would block
 * the page for one long task. Each frame runs at most `perFrame` deliveries:
 * the newest generation first (the view the reader just opened), in the
 * order they were made within one (top to bottom). Deliveries whose view is
 * gone are dropped without using a slot.
 */
export interface Delivery {
  /** Higher is newer: delivered first. */
  generation: number;
  /** False once the view that asked is gone. */
  alive: () => boolean;
  run: () => void;
}

export function createDelivery({
  perFrame,
  nextFrame,
}: {
  perFrame: number;
  nextFrame: (f: () => void) => void;
}) {
  const queue: (Delivery & { seq: number })[] = [];
  let seq = 0;
  let scheduled = false;

  function flush() {
    const live = queue.filter((d) => d.alive());
    live.sort((a, b) => b.generation - a.generation || a.seq - b.seq);
    const now = live.splice(0, perFrame);
    queue.length = 0;
    queue.push(...live);
    // the caller's state updates in one frame are batched into one render
    for (const d of now) d.run();
    if (queue.length) nextFrame(flush);
    else scheduled = false;
  }

  return function deliver(d: Delivery) {
    queue.push({ ...d, seq: ++seq });
    if (scheduled) return;
    scheduled = true;
    nextFrame(flush);
  };
}

/** The next animation frame (a timer where there are no frames: tests, node). */
export const nextFrame = (f: () => void) => {
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => f());
  else setTimeout(f, 16);
};
