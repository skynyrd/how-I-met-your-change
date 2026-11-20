import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OUTLINE, OUTLINE_REM, WIDE } from "../src/story/reader/media";
import { parsePlace, storedPlace, storePlace, writePlace } from "../src/story/reader/place";
import {
  markRevealed,
  noteInView,
  reveal,
  scrolledAway,
  scrollerOf,
  visibleBand,
} from "../src/story/reader/scroll";

// ── a very small DOM: boxes with a content position, inside a scroller ──

const INNER_HEIGHT = 800;

interface Style {
  position: string;
  overflowY: string;
}

class Box {
  parent: Box | null = null;
  children: Box[] = [];
  style: Style = { position: "static", overflowY: "visible" };
  scrollTop = 0;
  scrollHeight = 0;
  clientHeight = 0;
  offsetHeight = 0;
  isConnected = true;
  scrolls: { top: number; behavior: string }[] = [];
  /** A fixed viewport rect (bars, panes); otherwise from `y` in its scroller. */
  fixed: { top: number; bottom: number } | null = null;
  constructor(
    readonly tag: string,
    readonly attrs: Record<string, string> = {},
    /** Top within the scroller's content, and height. */
    public y = 0,
    public h = 0,
  ) {}
  add(...kids: Box[]) {
    for (const k of kids) {
      k.parent = this;
      this.children.push(k);
    }
    return this;
  }
  matches(sel: string): boolean {
    const attr = /^\[([\w-]+)(?:='([^']*)')?\]$/.exec(sel);
    if (attr)
      return attr[2] === undefined ? attr[1]! in this.attrs : this.attrs[attr[1]!] === attr[2];
    return this.tag === sel;
  }
  closest<T>(sel: string): T | null {
    for (let b: Box | null = this; b; b = b.parent) if (b.matches(sel)) return b as T;
    return null;
  }
  querySelector<T>(sel: string): T | null {
    for (const k of this.children) {
      if (k.matches(sel)) return k as T;
      const deep = k.querySelector<T>(sel);
      if (deep) return deep;
    }
    return null;
  }
  hasAttribute(name: string) {
    return name in this.attrs;
  }
  get nextElementSibling(): Box | null {
    const sibs = this.parent?.children ?? [];
    return sibs[sibs.indexOf(this) + 1] ?? null;
  }
  /** The scroller this box's content position is measured in. */
  scroller(): Box {
    for (let b = this.parent; b; b = b.parent) if ("data-pane" in b.attrs || b === page) return b;
    return page;
  }
  getBoundingClientRect() {
    if (this.fixed) return { ...this.fixed, left: 0 };
    const s = this.scroller();
    const base = s === page ? 0 : s.fixed!.top;
    const top = base + this.y - s.scrollTop;
    return { top, bottom: top + this.h, left: 0 };
  }
  scrollTo({ top, behavior }: { top: number; behavior: string }) {
    const view = this === page ? INNER_HEIGHT : this.clientHeight;
    this.scrollTop = Math.max(0, Math.min(top, this.scrollHeight - view));
    this.scrolls.push({ top, behavior });
  }
}

let page: Box;
let bars: Box[];
let reduceMotion = false;
let pointHits: Box[] = [];
let now = 0;
const rafs: (() => void)[] = [];

function runFrames() {
  let n = 0;
  while (rafs.length && n < 100) {
    rafs.shift()!();
    n++;
  }
  return n;
}

beforeEach(() => {
  page = new Box("html");
  page.scrollHeight = 6000;
  bars = [];
  reduceMotion = false;
  pointHits = [];
  now = 10_000;
  rafs.length = 0;
  const all = () => [...bars, page];
  vi.stubGlobal("document", {
    get scrollingElement() {
      return page;
    },
    querySelector: (sel: string) => {
      for (const b of all()) {
        if (b.matches(sel)) return b;
        const deep = b.querySelector(sel);
        if (deep) return deep;
      }
      return null;
    },
    elementsFromPoint: () => pointHits,
  });
  vi.stubGlobal("getComputedStyle", (el: Box) => el.style);
  vi.stubGlobal("innerHeight", INNER_HEIGHT);
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: q === "(prefers-reduced-motion: reduce)" && reduceMotion,
  }));
  vi.stubGlobal("requestAnimationFrame", (cb: () => void) => rafs.push(cb));
  vi.spyOn(performance, "now").mockImplementation(() => now);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A code pane at viewport top 120, 600 px tall, 4000 px of content. */
function pane({ head = 0 } = {}) {
  const p = new Box("div", { "data-pane": "code" });
  p.fixed = { top: 120, bottom: 720 };
  p.clientHeight = 600;
  p.scrollHeight = 4000;
  p.style = { position: "static", overflowY: "auto" };
  if (head) {
    const h = new Box("div", { "data-pane-head": "" });
    h.offsetHeight = head;
    p.add(h);
  }
  page.add(p);
  return p;
}

/** A line of code at content position `y`, in a row, in a file's figure. */
function line(parent: Box, y: number, { note = 0 } = {}) {
  const figure = new Box("figure");
  const row = new Box("div", { "data-row": "" });
  const el = new Box("span", {}, y, 20);
  row.add(el);
  figure.add(row);
  if (note) figure.add(new Box("div", { "data-callout-row": "" }, y + 20, note));
  parent.add(figure);
  return el;
}

const asEl = (b: Box) => b as unknown as HTMLElement;
const asEls = (b: Box) => b as unknown as Element;

describe("what scrolls to show a line", () => {
  it("is its pane when the pane scrolls, else the page", () => {
    const p = pane();
    const el = line(p, 100);
    expect(scrollerOf(asEls(el))).toBe(p);
    p.scrollHeight = 601; // fits, within a pixel of rounding
    expect(scrollerOf(asEls(el))).toBe(page);
    p.scrollHeight = 4000;
    p.style.overflowY = "visible"; // one column: the pane grows with its content
    expect(scrollerOf(asEls(el))).toBe(page);
    expect(scrollerOf(asEls(line(page, 50)))).toBe(page);
  });
});

describe("the part of a scroller the reader sees", () => {
  it("on the page: below the stuck bars, above a stuck pager", () => {
    const header = new Box("header");
    header.fixed = { top: 0, bottom: 56 };
    header.style.position = "sticky";
    const stepper = new Box("nav", { "data-stuck": "top" });
    stepper.fixed = { top: 56, bottom: 100 };
    stepper.style.position = "sticky";
    const pager = new Box("nav", { "data-stuck": "bottom" });
    pager.fixed = { top: 740, bottom: 800 };
    pager.style.position = "sticky";
    bars.push(header, stepper, pager);
    expect(visibleBand(asEl(page))).toEqual({ top: 100, bottom: 740 });
    // bars that scroll away with the page cover nothing
    stepper.style.position = "static";
    pager.style.position = "static";
    expect(visibleBand(asEl(page))).toEqual({ top: 56, bottom: INNER_HEIGHT });
  });

  it("in a pane: below its head, and below the file header stuck over a line", () => {
    const p = pane({ head: 40 });
    const el = line(p, 300);
    const fileHead = new Box("div", { "data-block-head": "" });
    fileHead.offsetHeight = 30;
    el.closest<Box>("figure")!.children.unshift(fileHead);
    fileHead.parent = el.closest<Box>("figure");
    expect(visibleBand(asEl(p), asEls(el))).toEqual({ top: 160, bottom: 720 });
    fileHead.style.position = "sticky";
    expect(visibleBand(asEl(p), asEls(el))).toEqual({ top: 190, bottom: 720 });
    expect(visibleBand(asEl(p))).toEqual({ top: 160, bottom: 720 });
  });
});

describe("revealing a line", () => {
  it("jumps to a far line, about a quarter down the pane, and re-measures as blocks settle", () => {
    const p = pane();
    const el = line(p, 2000);
    reveal(asEl(el));
    expect(p.scrolls).toEqual([{ top: 1832, behavior: "instant" }]);
    // 28% of the 600 px band below its top
    expect(el.getBoundingClientRect().top - 120).toBe(168);
    expect(scrolledAway(asEl(p))).toBe(false);

    // a block above takes its real (taller) size before the next frame
    el.y += 400;
    runFrames();
    expect(p.scrolls.at(-1)).toEqual({ top: 2232, behavior: "instant" });
    expect(el.getBoundingClientRect().top - 120).toBe(168);
    // and then it lets go
    expect(rafs).toHaveLength(0);
  });

  it("stops following a line that left the page", () => {
    const p = pane();
    const el = line(p, 2000);
    reveal(asEl(el));
    el.isConnected = false;
    el.y += 400;
    runFrames();
    expect(p.scrolls).toHaveLength(1);
  });

  it("glides to a near line when motion is allowed; jumps when it is not", () => {
    const p = pane();
    const el = line(p, 900);
    reveal(asEl(el));
    expect(p.scrolls).toEqual([{ top: 732, behavior: "smooth" }]);
    expect(rafs).toHaveLength(0); // a glide needs no settling

    p.scrollTop = 0;
    reduceMotion = true;
    reveal(asEl(el));
    expect(p.scrolls.at(-1)).toEqual({ top: 732, behavior: "instant" });

    p.scrollTop = 0;
    reduceMotion = false;
    reveal(asEl(el), { smooth: false });
    expect(p.scrolls.at(-1)).toEqual({ top: 732, behavior: "instant" });
  });

  it("keeps the open note under the line in view, but never pushes the line under the bars", () => {
    const p = pane();
    const el = line(p, 900, { note: 500 });
    reveal(asEl(el), { smooth: false });
    const callout = el.closest<Box>("figure")!.children[1]!;
    expect(p.scrolls.at(-1)!.top).toBe(836);
    expect(callout.getBoundingClientRect().bottom).toBe(720 - 16);

    // a note taller than the pane: the line stays just below the pane's top
    const tall = line(p, 2400, { note: 2000 });
    p.scrollTop = 0;
    reveal(asEl(tall), { smooth: false });
    expect(tall.getBoundingClientRect().top).toBe(120 + 8);
  });

  it("with ifNeeded, leaves a line in view where it is (and never moves the page)", () => {
    const p = pane();
    p.scrollTop = 500;
    const el = line(p, 700); // at viewport 320: in view
    reveal(asEl(el), { ifNeeded: true });
    expect(p.scrolls).toEqual([]);
    // the reader's own scrolling is measured from here
    p.scrollTop = 750;
    expect(scrolledAway(asEl(p))).toBe(false);
    p.scrollTop = 801;
    expect(scrolledAway(asEl(p))).toBe(true);

    const onPage = line(page, 3000);
    reveal(asEl(onPage), { ifNeeded: true });
    expect(page.scrolls).toEqual([]);
  });

  it("never scrolls above the top", () => {
    const p = pane();
    p.scrollTop = 1000;
    const el = line(p, 10);
    reveal(asEl(el), { smooth: false });
    expect(p.scrolls.at(-1)!.top).toBe(0);
  });
});

describe("telling the reader's scrolling from ours", () => {
  it("is more than half a screen from where we left the scroller", () => {
    const p = pane();
    markRevealed(asEl(p), 1000);
    p.scrollTop = 1300;
    expect(scrolledAway(asEl(p))).toBe(false);
    p.scrollTop = 1301;
    expect(scrolledAway(asEl(p))).toBe(true);
    p.scrollTop = 699;
    expect(scrolledAway(asEl(p))).toBe(true);
  });

  it("measures the page by the window's height", () => {
    markRevealed(asEl(page), 2000);
    page.scrollTop = 2400;
    expect(scrolledAway(asEl(page))).toBe(false);
    page.scrollTop = 2401;
    expect(scrolledAway(asEl(page))).toBe(true);
  });

  it("clamps a mark to what the scroller can reach", () => {
    const p = pane();
    markRevealed(asEl(p), 99_999); // can reach 3400 at most
    p.scrollTop = 3400;
    expect(scrolledAway(asEl(p))).toBe(false);
    markRevealed(asEl(p), -50);
    p.scrollTop = 0;
    expect(scrolledAway(asEl(p))).toBe(false);
  });

  it("counts from the top when we never scrolled it", () => {
    const p = pane();
    p.scrollTop = 301;
    expect(scrolledAway(asEl(p))).toBe(true);
  });

  it("is never the reader while our own glide is under way", () => {
    const p = pane();
    markRevealed(asEl(p), 2000, true);
    p.scrollTop = 0; // the glide has only started
    expect(scrolledAway(asEl(p))).toBe(false);
    now += 899;
    expect(scrolledAway(asEl(p))).toBe(false);
    now += 2;
    expect(scrolledAway(asEl(p))).toBe(true);
  });
});

describe("the note to open next after the reader scrolled", () => {
  it("reads the lines' places in the pane, below a file header stuck at its top", () => {
    const p = pane({ head: 40 }); // band 160 … 720
    const lines = new Map([1, 2, 3].map((n, i) => [n, line(p, 100 + i * 300)]));
    // note 1 at 220, note 2 at 520, note 3 at 820 (below)
    const at = (n: number) => (lines.get(n) ? asEls(lines.get(n)!) : null);
    expect(noteInView(asEl(p), "forward", [1, 2, 3], at)).toBe(1);
    expect(noteInView(asEl(p), "back", [1, 2, 3], at)).toBe(2);

    // a file's header is stuck at the top, over note 1's line
    const head = new Box("div", { "data-block-head": "" });
    head.fixed = { top: 160, bottom: 240 };
    pointHits = [head];
    expect(noteInView(asEl(p), "forward", [1, 2, 3], at)).toBe(2);
  });

  it("skips notes whose lines are not drawn", () => {
    const p = pane();
    const two = line(p, 400);
    expect(noteInView(asEl(p), "forward", [1, 2], (n) => (n === 2 ? asEls(two) : null))).toBe(2);
    expect(noteInView(asEl(p), "forward", [1], () => null)).toBeNull();
  });
});

describe("the reader's place, kept for this tab", () => {
  const STEPS = ["problem", "c-C1", "c-C3"];

  it("reads an encoded or zero-padded address, and survives a broken escape", () => {
    expect(parsePlace("#c%2DC1/3", STEPS)).toEqual({ stepId: "c-C1", note: 3 });
    expect(parsePlace("#c-C1/007", STEPS)).toEqual({ stepId: "c-C1", note: 7 });
    expect(parsePlace("#c-C1/x", STEPS)).toBeNull();
    expect(parsePlace("#c-C1/%E0%A4%A", STEPS)).toBeNull();
    expect(parsePlace("#c-C1/-2", STEPS)).toBeNull();
  });

  it("comes back from session storage, if it is still a step", () => {
    const m = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => m.set(k, v),
    });
    storePlace("/s/abc", { stepId: "c-C3", note: 4 });
    expect(m.get("himyc-place:/s/abc")).toBe("c-C3/4");
    expect(storedPlace("/s/abc", STEPS)).toEqual({ stepId: "c-C3", note: 4 });
    // another story's place is its own; a step the story lost is no place
    expect(storedPlace("/s/other", STEPS)).toBeNull();
    expect(storedPlace("/s/abc", ["problem"])).toBeNull();
    storePlace("/s/abc", { stepId: "problem", note: null });
    expect(m.get("himyc-place:/s/abc")).toBe("problem");
  });

  it("is simply not kept where storage is blocked", () => {
    vi.stubGlobal("sessionStorage", {
      getItem() {
        throw new Error("blocked");
      },
      setItem() {
        throw new Error("blocked");
      },
    });
    expect(() => storePlace("/s/abc", { stepId: "c-C1", note: 1 })).not.toThrow();
    expect(storedPlace("/s/abc", STEPS)).toBeNull();
  });

  it("goes into the address without a history entry, keeping the router's state", () => {
    const loc = { pathname: "/s/abc", search: "?q=1", hash: "#c-C1/2" };
    const replace = vi.fn((_state: unknown, _t: string, url: string) => {
      loc.hash = url.slice(url.indexOf("#"));
    });
    const state = { idx: 3, key: "k" };
    vi.stubGlobal("location", loc);
    vi.stubGlobal("history", { state, replaceState: replace });

    writePlace({ stepId: "c-C1", note: 2 }, "/s/abc?q=1");
    expect(replace).not.toHaveBeenCalled(); // already there

    writePlace({ stepId: "c-C3", note: 5 }, "/s/abc?q=1");
    expect(replace).toHaveBeenCalledWith(state, "", "/s/abc?q=1#c-C3/5");

    // a late write after the reader went to the Diff page (or `#diff` offline)
    replace.mockClear();
    loc.pathname = "/s/abc/diff";
    writePlace({ stepId: "c-C1", note: 1 }, "/s/abc?q=1");
    loc.pathname = "/s/abc";
    loc.hash = "#diff/F3";
    writePlace({ stepId: "c-C1", note: 1 }, "/s/abc?q=1");
    expect(replace).not.toHaveBeenCalled();

    loc.hash = "";
    replace.mockImplementation(() => {
      throw new Error("SecurityError");
    });
    expect(() => writePlace({ stepId: "c-C1", note: 1 }, "/s/abc?q=1")).not.toThrow();
  });
});

describe("the reader's layouts match its stylesheets", () => {
  const css = (p: string) => readFileSync(join(import.meta.dirname, "../src/story", p), "utf8");
  const sizeQueries = (text: string) =>
    [...text.matchAll(/@media ([^{]+)\{/g)]
      .map((m) => m[1]!.trim())
      .filter((q) => /min-(width|height)/.test(q));

  it("uses only the two layouts media.ts names (or their negation)", () => {
    const queries = [
      ...sizeQueries(css("StoryStepper.module.css")),
      ...sizeQueries(css("SplitDiff.module.css")),
    ];
    expect(queries).toContain(WIDE);
    expect(queries).toContain(OUTLINE);
    for (const q of queries) expect([WIDE, OUTLINE, `not all and ${WIDE}`]).toContain(q);
  });

  it("gives the outline the width media.ts reserves for it", () => {
    expect(css("StoryStepper.module.css")).toContain(`--outline-w: ${OUTLINE_REM}rem;`);
  });
});
