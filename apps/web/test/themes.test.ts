import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HOUSE_FONTS } from "@himyc/schema";
import { describe, expect, it } from "vitest";
import {
  backgroundsOf,
  contrast,
  THEMES,
  themeFamilies,
  themesCss,
  themesWithFontsOf,
  themeVars,
} from "../src/design/themes";

const web = join(import.meta.dirname, "..");

describe("themes", () => {
  it("offers at least 12 themes besides Paper and Ink, each with its own fonts", () => {
    expect(THEMES.length).toBeGreaterThanOrEqual(14);
    expect(new Set(THEMES.map((t) => t.id)).size).toBe(THEMES.length);
    const sets = THEMES.filter((t) => t.id !== "dark").map(
      (t) => `${t.fonts.serif}|${t.fonts.sans}|${t.fonts.mono}`,
    );
    expect(new Set(sets).size).toBe(sets.length);
  });

  it("loads every font family a theme names", () => {
    const imports = [
      ...readFileSync(join(web, "src/design/fonts.ts"), "utf8").matchAll(/import "([^"]+)";/g),
    ].map((m) => m[1]!);
    const families = new Set(
      imports.flatMap((spec) => {
        const css = readFileSync(join(web, "node_modules", spec), "utf8");
        return [...css.matchAll(/font-family: '([^']+)'/g)].map((m) => m[1]!);
      }),
    );
    for (const t of THEMES)
      for (const stack of Object.values(t.fonts)) {
        const first = /^"([^"]+)"/.exec(stack)![1]!;
        expect(families.has(first), `${t.id}: ${first}`).toBe(true);
      }
  });

  for (const t of THEMES)
    it(`${t.name}: all text and code reach WCAG AA`, () => {
      const v = themeVars(t);
      const bg = backgroundsOf(t);
      for (const k of [
        "--ink",
        "--ink-2",
        "--ink-3",
        "--mark-ink",
        "--diff-add-ink",
        "--diff-del-ink",
      ])
        for (const b of bg.code)
          expect(contrast(v[k]!, b), `${k} on ${b}`).toBeGreaterThanOrEqual(4.5);
      for (const k of Object.keys(t.syntax))
        for (const b of bg.code)
          expect(contrast(v[`--syn-${k}`]!, b), `--syn-${k} on ${b}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(v["--on-mark"]!, t.colors.mark)).toBeGreaterThanOrEqual(4.5);
    });

  for (const t of THEMES)
    it(`${t.name}: the focus ring and the markers reach 3:1 (WCAG 1.4.11)`, () => {
      const v = themeVars(t);
      const bg = backgroundsOf(t);
      // the focus ring on the page's backgrounds
      for (const b of [t.colors.paper, t.colors.paper2])
        expect(contrast(v["--focus"]!, b), `--focus on ${b}`).toBeGreaterThanOrEqual(3);
      // markers on every code background: plain, added, removed, and the active wash
      for (const b of bg.code)
        expect(contrast(v["--mark-ui"]!, b), `--mark-ui on ${b}`).toBeGreaterThanOrEqual(3);
      expect(contrast(v["--on-mark-ui"]!, v["--mark-ui"]!)).toBeGreaterThanOrEqual(4.5);
      // the accent itself stays where it already reads
      if (bg.code.every((b) => contrast(t.colors.mark, b) >= 3))
        expect(v["--mark-ui"]).toBe(t.colors.mark);
    });

  it("generates CSS for Auto and every theme", () => {
    const css = themesCss();
    for (const t of THEMES) expect(css).toContain(`:root[data-theme="${t.id}"]`);
    expect(css).toContain("@media (prefers-color-scheme: dark)");
  });

  it("Paper and Ink are the house fonts that pages made without a browser embed", () => {
    for (const id of ["light", "dark"])
      expect(themeFamilies(THEMES.find((t) => t.id === id)!)).toEqual(Object.values(HOUSE_FONTS));
  });

  it("offers an offline page only the themes its fonts can show", () => {
    // a Paper export: Auto, Paper and Ink share the house fonts
    expect(themesWithFontsOf("light")).toEqual(["system", "light", "dark"]);
    expect(themesWithFontsOf("dark")).toEqual(["system", "light", "dark"]);
    // every other theme has fonts of its own
    expect(themesWithFontsOf("nord")).toEqual(["nord"]);
    // Solarized Dark and Ayu Light share Fira Code but not the rest
    expect(themesWithFontsOf("ayu-light")).toEqual(["ayu-light"]);
    expect(themesWithFontsOf("no-such-theme")).toEqual(["system", "light", "dark"]);
  });
});
