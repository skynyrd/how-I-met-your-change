import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installThemes, THEMES, themesCss } from "../src/design/themes";
import { useNarrow, useWrapLines, WRAP_KEY } from "../src/diff/wrap";
import { usePref } from "../src/story/prefs";
import {
  applyTheme,
  configureTheme,
  offeredThemes,
  savedTheme,
  setTheme,
  useResolvedScheme,
} from "../src/ui/hooks";

// Per-viewer preferences in browser storage: best effort, the page works
// without storage. Hooks are rendered on the server renderer, which runs
// their initial state; the setters they hand out still write storage.

function memoryStorage(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return {
    map: m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
  };
}

const blockedStorage = {
  getItem() {
    throw new DOMException("blocked", "SecurityError");
  },
  setItem() {
    throw new DOMException("quota", "QuotaExceededError");
  },
  removeItem() {
    throw new DOMException("blocked", "SecurityError");
  },
};

/** Renders a hook once and hands back what it returned. */
function runHook<T>(hook: () => T): T {
  let out: T | undefined;
  function Probe() {
    out = hook();
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  return out as T;
}

afterEach(() => vi.unstubAllGlobals());

describe("a reader preference (story/prefs)", () => {
  const parseSize = (raw: string) => {
    const n = Number(raw);
    return Number.isInteger(n) && n > 0 ? n : null;
  };

  it("starts from the stored value, parsed", () => {
    vi.stubGlobal("localStorage", memoryStorage({ "himyc-size": "17" }));
    expect(runHook(() => usePref("himyc-size", parseSize))[0]).toBe(17);
  });

  it("is null when nothing is stored, or what is stored no longer parses", () => {
    vi.stubGlobal("localStorage", memoryStorage({ "himyc-size": "huge" }));
    expect(runHook(() => usePref("himyc-size", parseSize))[0]).toBeNull();
    expect(runHook(() => usePref("himyc-other", parseSize))[0]).toBeNull();
  });

  it("is null, not an error, when storage is blocked or missing", () => {
    vi.stubGlobal("localStorage", blockedStorage);
    const [value, set] = runHook(() => usePref("himyc-size", parseSize));
    expect(value).toBeNull();
    expect(() => set(3)).not.toThrow();
    expect(() => set(null)).not.toThrow();
    vi.stubGlobal("localStorage", undefined);
    expect(runHook(() => usePref("himyc-size", parseSize))[0]).toBeNull();
  });

  it("stores a choice as text, and forgets it when set to null", () => {
    const store = memoryStorage();
    vi.stubGlobal("localStorage", store);
    const [, set] = runHook(() => usePref<number>("himyc-size", parseSize));
    set(21);
    expect(store.map.get("himyc-size")).toBe("21");
    set(null);
    expect(store.map.has("himyc-size")).toBe(false);
    const [, setMode] = runHook(() =>
      usePref<"a" | "b">("himyc-mode", (r) => (r === "a" || r === "b" ? r : null)),
    );
    setMode("b");
    expect(store.map.get("himyc-mode")).toBe("b");
  });
});

describe("wrapping long lines, remembered (diff/wrap)", () => {
  it("follows the window width until the reader chooses", () => {
    vi.stubGlobal("localStorage", memoryStorage());
    vi.stubGlobal("innerWidth", 1280);
    expect(runHook(useWrapLines)[0]).toBe(true);
    vi.stubGlobal("innerWidth", 1920);
    expect(runHook(useWrapLines)[0]).toBe(false);
  });

  it("keeps the reader's choice over the width, and writes it as on/off", () => {
    const store = memoryStorage({ [WRAP_KEY]: "on" });
    vi.stubGlobal("localStorage", store);
    vi.stubGlobal("innerWidth", 2560);
    const [wrap, setWrap] = runHook(useWrapLines);
    expect(wrap).toBe(true);
    setWrap(false);
    expect(store.map.get(WRAP_KEY)).toBe("off");
    setWrap(true);
    expect(store.map.get(WRAP_KEY)).toBe("on");
  });

  it("works in private mode (storage throws)", () => {
    vi.stubGlobal("localStorage", blockedStorage);
    vi.stubGlobal("innerWidth", 1000);
    const [wrap, setWrap] = runHook(useWrapLines);
    expect(wrap).toBe(true);
    expect(() => setWrap(false)).not.toThrow();
  });

  it("knows a phone-sized window, and is wide without matchMedia", () => {
    expect(runHook(useNarrow)).toBe(false);
    const asked: string[] = [];
    vi.stubGlobal("matchMedia", (q: string) => {
      asked.push(q);
      return { matches: true, addEventListener() {}, removeEventListener() {} };
    });
    expect(runHook(useNarrow)).toBe(true);
    expect(asked).toEqual(["(max-width: 700px)"]);
  });
});

describe("the page's theme (ui/hooks)", () => {
  let attrs: Map<string, string>;
  beforeEach(() => {
    attrs = new Map();
    vi.stubGlobal("document", {
      documentElement: {
        setAttribute: (k: string, v: string) => attrs.set(k, v),
        removeAttribute: (k: string) => attrs.delete(k),
      },
    });
    configureTheme({ key: "himyc-theme", initial: "system", offer: null });
  });

  it("comes back as chosen, when it is still a theme", () => {
    vi.stubGlobal("localStorage", memoryStorage({ "himyc-theme": "dark" }));
    expect(savedTheme()).toBe("dark");
    vi.stubGlobal("localStorage", memoryStorage({ "himyc-theme": "system" }));
    expect(savedTheme()).toBe("system");
  });

  it("falls back to the default for a theme that no longer exists, or no storage", () => {
    vi.stubGlobal("localStorage", memoryStorage({ "himyc-theme": "solarized" }));
    expect(savedTheme()).toBe("system");
    vi.stubGlobal("localStorage", blockedStorage);
    expect(savedTheme()).toBe("system");
  });

  it("an offline page keeps its own key, default and offer", () => {
    const store = memoryStorage({ "himyc-theme": "dark", "himyc-theme:s1": "dark" });
    vi.stubGlobal("localStorage", store);
    configureTheme({ key: "himyc-theme:s1", initial: "light", offer: ["light"] });
    expect(offeredThemes()).toEqual(["light"]);
    // dark is a theme, but not one this page can show
    expect(savedTheme()).toBe("light");
    configureTheme({ offer: ["light", "dark"] });
    expect(savedTheme()).toBe("dark");
    configureTheme({ offer: null });
    expect(offeredThemes()).toBeNull();
  });

  it("is put on the page as data-theme, and Auto removes it", () => {
    applyTheme("dark");
    expect(attrs.get("data-theme")).toBe("dark");
    applyTheme("system");
    expect(attrs.has("data-theme")).toBe(false);
  });

  it("setting it remembers it and applies it, even without storage", () => {
    const store = memoryStorage();
    vi.stubGlobal("localStorage", store);
    setTheme("light");
    expect(store.map.get("himyc-theme")).toBe("light");
    expect(attrs.get("data-theme")).toBe("light");
    vi.stubGlobal("localStorage", blockedStorage);
    expect(() => setTheme("dark")).not.toThrow();
    expect(attrs.get("data-theme")).toBe("dark");
  });

  it("resolves Auto to the system's scheme, and a theme to its own", () => {
    vi.stubGlobal("localStorage", memoryStorage());
    const media = (dark: boolean) =>
      vi.stubGlobal("matchMedia", (q: string) => ({
        matches: q === "(prefers-color-scheme: dark)" && dark,
        addEventListener() {},
        removeEventListener() {},
      }));
    media(true);
    expect(runHook(useResolvedScheme)).toBe("dark");
    media(false);
    expect(runHook(useResolvedScheme)).toBe("light");
    configureTheme({ initial: "dark" });
    expect(runHook(useResolvedScheme)).toBe("dark");
    configureTheme({ initial: "light" });
    media(true);
    expect(runHook(useResolvedScheme)).toBe("light");
  });
});

describe("installing the theme stylesheet (design/themes)", () => {
  it("adds one <style> to the head, and refreshes it instead of adding another", () => {
    const byId = new Map<string, { id: string; textContent: string }>();
    const head: unknown[] = [];
    vi.stubGlobal("document", {
      getElementById: (id: string) => byId.get(id) ?? null,
      createElement: (tag: string) => {
        expect(tag).toBe("style");
        return { id: "", textContent: "" };
      },
      head: {
        appendChild: (el: { id: string; textContent: string }) => {
          head.push(el);
          byId.set(el.id, el);
        },
      },
    });
    installThemes();
    installThemes();
    expect(head).toHaveLength(1);
    const el = byId.get("himyc-themes")!;
    expect(el.textContent).toBe(themesCss());
    for (const t of THEMES) expect(el.textContent).toContain(`:root[data-theme="${t.id}"]`);
  });

  it("does nothing where there is no document", () => {
    expect(typeof document).toBe("undefined");
    expect(() => installThemes()).not.toThrow();
  });
});
