import { afterEach, describe, expect, it, vi } from "vitest";
import { keepCodeFacesWarm, warmCodeFaces } from "../src/code/codeFonts";

// The code font's italic and bold faces are asked for up front, so that
// highlighting arriving later does not re-lay out every line of a big step.

function page(vars: Record<string, string>) {
  const loads: string[] = [];
  const state = { vars };
  vi.stubGlobal("getComputedStyle", () => ({
    getPropertyValue: (v: string) => state.vars[v] ?? "",
  }));
  vi.stubGlobal("document", {
    documentElement: { id: "root" },
    fonts: {
      load: (font: string) => {
        loads.push(font);
        return font.includes("fail")
          ? Promise.reject(new Error("no such face"))
          : Promise.resolve([]);
      },
    },
  });
  return { loads, state };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("warming the code font's faces", () => {
  it("does nothing without a document or a font loader", () => {
    expect(() => warmCodeFaces()).not.toThrow();
    vi.stubGlobal("document", { fonts: undefined });
    expect(() => warmCodeFaces()).not.toThrow();
  });

  it("asks for the regular, italic, the theme's bold and semibold faces — once per font", () => {
    const { loads, state } = page({ "--font-mono": ' "JetBrains Mono Variable", monospace ' });
    warmCodeFaces();
    expect(loads).toEqual([
      '400 1em "JetBrains Mono Variable", monospace',
      'italic 400 1em "JetBrains Mono Variable", monospace',
      '600 1em "JetBrains Mono Variable", monospace',
      '600 1em "JetBrains Mono Variable", monospace',
    ]);
    warmCodeFaces();
    expect(loads).toHaveLength(4);

    // a theme with a heavier bold asks again
    state.vars = { ...state.vars, "--syn-bold": " 700 " };
    warmCodeFaces();
    expect(loads.slice(4)).toEqual([
      '400 1em "JetBrains Mono Variable", monospace',
      'italic 400 1em "JetBrains Mono Variable", monospace',
      '700 1em "JetBrains Mono Variable", monospace',
      '600 1em "JetBrains Mono Variable", monospace',
    ]);
  });

  it("asks for nothing before the theme's stylesheet names a font", () => {
    const { loads } = page({ "--font-mono": "   " });
    warmCodeFaces();
    expect(loads).toEqual([]);
  });

  it("swallows a face that fails to load", async () => {
    const { loads } = page({ "--font-mono": "fail-mono" });
    expect(() => warmCodeFaces()).not.toThrow();
    expect(loads).toHaveLength(4);
    await new Promise((r) => setTimeout(r, 0)); // no unhandled rejection
  });
});

describe("keeping the faces warm across theme changes", () => {
  it("warms after the theme stylesheet is in, then on every data-theme change, set up once", () => {
    vi.useFakeTimers();
    const { loads, state } = page({ "--font-mono": "Mono A" });
    const observers: { cb: () => void; target: unknown; options: MutationObserverInit }[] = [];
    vi.stubGlobal(
      "MutationObserver",
      class {
        constructor(readonly cb: () => void) {}
        observe(target: unknown, options: MutationObserverInit) {
          observers.push({ cb: this.cb, target, options });
        }
      },
    );
    keepCodeFacesWarm();
    keepCodeFacesWarm();
    expect(observers).toHaveLength(1);
    expect(observers[0]!.options).toEqual({ attributes: true, attributeFilter: ["data-theme"] });
    expect(observers[0]!.target).toEqual({ id: "root" });
    expect(loads).toEqual([]); // not before the stylesheet is in
    vi.runAllTimers();
    expect(loads).toHaveLength(4);
    state.vars = { "--font-mono": "Mono B" };
    observers[0]!.cb();
    expect(loads.slice(4).every((l) => l.endsWith("Mono B"))).toBe(true);
  });
});
