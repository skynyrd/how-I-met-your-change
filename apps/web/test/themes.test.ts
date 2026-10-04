import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { backgroundsOf, contrast, THEMES, themesCss, themeVars } from "../src/design/themes";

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

  it("generates CSS for Auto and every theme", () => {
    const css = themesCss();
    for (const t of THEMES) expect(css).toContain(`:root[data-theme="${t.id}"]`);
    expect(css).toContain("@media (prefers-color-scheme: dark)");
  });
});
