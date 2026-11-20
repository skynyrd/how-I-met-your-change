import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { land } from "../src/diff/land";
import { whenNear } from "../src/diff/near";
import { initialWrap, WRAP_BELOW_PX } from "../src/diff/wrap";

/** Animation frames run by hand; the clock moves only when a test says so. */
function frames() {
  const queue: [number, FrameRequestCallback][] = [];
  const cancelled = new Set<number>();
  let id = 0;
  let now = 1000;
  const listeners = new Map<string, { fn: EventListener; options: unknown }>();
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    queue.push([++id, cb]);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (n: number) => cancelled.add(n));
  vi.stubGlobal("addEventListener", (t: string, fn: EventListener, options: unknown) =>
    listeners.set(t, { fn, options }),
  );
  vi.stubGlobal("removeEventListener", (t: string, fn: EventListener) => {
    if (listeners.get(t)?.fn === fn) listeners.delete(t);
  });
  vi.spyOn(performance, "now").mockImplementation(() => now);
  return {
    listeners,
    pending: () => queue.filter(([n]) => !cancelled.has(n)).length,
    /** Runs up to `max` frames; returns how many ran. */
    run(max = 1000, msPerFrame = 16) {
      let ran = 0;
      while (queue.length && ran < max) {
        const [n, cb] = queue.shift()!;
        if (cancelled.has(n)) continue;
        now += msPerFrame;
        cb(now);
        ran++;
      }
      return ran;
    },
  };
}

/** An element whose top the browser puts at `placeAt` when it scrolls it into view. */
function target(top: number, placeAt = 64) {
  const el = {
    top,
    scrollIntoView: vi.fn(() => {
      el.top = placeAt;
    }),
    getBoundingClientRect: () => ({ top: el.top }),
  };
  return el;
}

const asEl = (x: unknown) => x as HTMLElement;

describe("landing on a deep link's target (Diff page)", () => {
  let f: ReturnType<typeof frames>;
  beforeEach(() => {
    f = frames();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("scrolls the target into place at once, then lets go once it has held still", () => {
    const el = target(900);
    land(() => asEl(el), "start");
    expect(Object.keys(Object.fromEntries(f.listeners)).sort()).toEqual([
      "keydown",
      "pointerdown",
      "touchstart",
      "wheel",
    ]);
    for (const { options } of f.listeners.values())
      expect(options).toEqual({ capture: true, passive: true });
    // one frame to place it, six still frames to be sure
    expect(f.run()).toBe(7);
    expect(el.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(el.scrollIntoView).toHaveBeenCalledWith({ block: "start", behavior: "instant" });
    expect(f.pending()).toBe(0);
    expect(f.listeners.size).toBe(0);
  });

  it("centers when asked, and honours its own still-frame count", () => {
    const el = target(900, 300);
    land(() => asEl(el), "center", { stillFrames: 2 });
    expect(f.run()).toBe(3);
    expect(el.scrollIntoView).toHaveBeenCalledWith({ block: "center", behavior: "instant" });
  });

  it("corrects a drift of more than 2 px (content rendering above), not sub-pixel jitter", () => {
    const el = target(900);
    land(() => asEl(el), "start");
    f.run(1);
    expect(el.scrollIntoView).toHaveBeenCalledTimes(1);
    el.top = 66; // 2 px: font metrics, not a drift
    f.run(1);
    expect(el.scrollIntoView).toHaveBeenCalledTimes(1);
    el.top = 400; // a file above rendered at its real height
    f.run(1);
    expect(el.scrollIntoView).toHaveBeenCalledTimes(2);
    // the still count starts over after a correction
    expect(f.run()).toBe(6);
    expect(el.scrollIntoView).toHaveBeenCalledTimes(2);
  });

  it("waits for a target that is not rendered yet", () => {
    const el = target(900);
    let calls = 0;
    land(() => (++calls > 3 ? asEl(el) : null), "start");
    f.run(3);
    expect(el.scrollIntoView).not.toHaveBeenCalled();
    f.run();
    expect(el.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(f.pending()).toBe(0);
  });

  it("gives up after its time limit when the page never settles", () => {
    const el = target(900);
    // every frame something above it changes height again
    el.scrollIntoView.mockImplementation(() => {
      el.top = 64;
    });
    const find = () => {
      el.top += 50;
      return asEl(el);
    };
    land(find, "start", { maxMs: 500 });
    const ran = f.run(1000, 100);
    // frames at 100 … 500 ms go on (500 is not past 500); the one at 600 ms is the last
    expect(ran).toBe(6);
    expect(el.scrollIntoView).toHaveBeenCalledTimes(6);
    expect(f.pending()).toBe(0);
    expect(f.listeners.size).toBe(0);
  });

  it("never fights the reader: their first wheel, key or touch stops it", () => {
    const el = target(900);
    land(() => asEl(el), "start");
    f.run(1);
    f.listeners.get("wheel")!.fn(new Event("wheel"));
    expect(f.listeners.size).toBe(0);
    expect(f.run()).toBe(0);
    expect(el.scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it("can be cancelled before its first frame", () => {
    const el = target(900);
    const cancel = land(() => asEl(el), "start");
    cancel();
    expect(f.run()).toBe(0);
    expect(el.scrollIntoView).not.toHaveBeenCalled();
    expect(f.listeners.size).toBe(0);
  });
});

describe("telling a hunk it is near the viewport", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("says so at once where there is no IntersectionObserver", () => {
    expect(typeof IntersectionObserver).toBe("undefined");
    const near = vi.fn();
    const cancel = whenNear({} as Element, near);
    expect(near).toHaveBeenCalledTimes(1);
    expect(() => cancel()).not.toThrow();
  });

  it("shares one observer, calls each hunk once it intersects, and forgets it", () => {
    const made: FakeObserver[] = [];
    class FakeObserver {
      observed = new Set<Element>();
      unobserved: Element[] = [];
      constructor(
        readonly cb: (entries: { target: Element; isIntersecting: boolean }[]) => void,
        readonly options: IntersectionObserverInit,
      ) {
        made.push(this);
      }
      observe(el: Element) {
        this.observed.add(el);
      }
      unobserve(el: Element) {
        this.observed.delete(el);
        this.unobserved.push(el);
      }
    }
    vi.stubGlobal("IntersectionObserver", FakeObserver);
    const a = {} as Element;
    const b = {} as Element;
    const c = {} as Element;
    const nearA = vi.fn();
    const nearB = vi.fn();
    const nearC = vi.fn();
    whenNear(a, nearA);
    const cancelB = whenNear(b, nearB);
    const cancelC = whenNear(c, nearC);
    expect(made).toHaveLength(1);
    const io = made[0]!;
    expect(io.options.rootMargin).toBe("800px 0px");
    expect([...io.observed]).toEqual([a, b, c]);

    // leaving (or not yet reaching) the margin is not "near"
    io.cb([{ target: a, isIntersecting: false }]);
    expect(nearA).not.toHaveBeenCalled();

    io.cb([
      { target: a, isIntersecting: true },
      { target: c, isIntersecting: true },
    ]);
    expect(nearA).toHaveBeenCalledTimes(1);
    expect(nearC).toHaveBeenCalledTimes(1);
    expect(io.observed.has(a)).toBe(false);
    // a second report for the same element (already queued) calls nothing again
    io.cb([{ target: a, isIntersecting: true }]);
    expect(nearA).toHaveBeenCalledTimes(1);

    // cancelling a hunk still waiting stops watching it; it is never called
    cancelB();
    expect(io.observed.has(b)).toBe(false);
    io.cb([{ target: b, isIntersecting: true }]);
    expect(nearB).not.toHaveBeenCalled();

    // cancelling one already told is a no-op
    const before = io.unobserved.length;
    cancelC();
    expect(io.unobserved.length).toBe(before);
  });
});

describe("wrapping long lines on the Diff page", () => {
  it("wraps below 1600 px unless the reader chose otherwise", () => {
    expect(WRAP_BELOW_PX).toBe(1600);
    expect(initialWrap(null, 1599)).toBe(true);
    expect(initialWrap(null, 1600)).toBe(false);
    expect(initialWrap(null, 2560)).toBe(false);
    expect(initialWrap("on", 2560)).toBe(true);
    expect(initialWrap("off", 390)).toBe(false);
  });

  it("treats a stored value it does not know as no choice", () => {
    expect(initialWrap("true", 2560)).toBe(false);
    expect(initialWrap("", 800)).toBe(true);
    expect(initialWrap("ON", 800)).toBe(true);
    expect(initialWrap("ON", 1800)).toBe(false);
  });
});
