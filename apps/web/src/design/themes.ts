/**
 * The two UI color schemes, light and dark (Mantine follows them, see
 * design/mantine.ts). One sans for the UI and the prose (Inter), one mono for
 * code (JetBrains Mono). Text colors are checked — and nudged if needed — so
 * both keep WCAG AA (4.5:1) on their backgrounds, diff tints included.
 */

import { HOUSE_FONTS } from "@himyc/schema";

type Hex = string;
type Rgba = [number, number, number, number];

export interface ThemeDef {
  id: string;
  name: string;
  /** Where the palette comes from (open-source editor themes). */
  credit: string;
  dark: boolean;
  fonts: { serif: string; sans: string; mono: string };
  colors: {
    paper: Hex;
    paper2: Hex;
    ink: Hex;
    ink2: Hex;
    ink3: Hex;
    rule: Hex;
    mark: Hex;
    markInk: Hex;
    add: Rgba;
    addInk: Hex;
    del: Rgba;
    delInk: Hex;
  };
  syntax: {
    fg: Hex;
    dim: Hex;
    faint: Hex;
    kw: Hex;
    str: Hex;
    num: Hex;
    type: Hex;
    fn: Hex;
  };
  /** Keyword weight: 650 = set in bold, 400 = like most editor themes. */
  keywordWeight?: number;
}

const F = {
  sans: (f: string) => `"${f}", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`,
  mono: (f: string) => `"${f}", ui-monospace, "SF Mono", Menlo, Consolas, monospace`,
};
// no serif: the "serif" slot (story prose) is set in the sans as well
const fonts = (serif: string, sans: string, mono: string) => ({
  serif: F.sans(serif),
  sans: F.sans(sans),
  mono: F.mono(mono),
});

export const THEMES: ThemeDef[] = [
  {
    id: "light",
    name: "Light",
    credit: "Neutral grays and GitHub-style diff and syntax colors",
    dark: false,
    fonts: fonts(HOUSE_FONTS.serif, HOUSE_FONTS.sans, HOUSE_FONTS.mono),
    colors: {
      paper: "#ffffff",
      paper2: "#f6f8fa",
      ink: "#1f2328",
      ink2: "#59636e",
      ink3: "#6e7781",
      rule: "#d1d9e0",
      mark: "#4263eb",
      markInk: "#364fc7",
      add: [46, 160, 67, 0.14],
      addInk: "#1a7f37",
      del: [248, 81, 73, 0.13],
      delInk: "#cf222e",
    },
    syntax: {
      fg: "#1f2328",
      dim: "#59636e",
      faint: "#6e7781",
      kw: "#cf222e",
      str: "#0a3069",
      num: "#0550ae",
      type: "#953800",
      fn: "#8250df",
    },
  },
  {
    id: "dark",
    name: "Dark",
    credit: "Neutral grays and GitHub-style diff and syntax colors",
    dark: true,
    fonts: fonts(HOUSE_FONTS.serif, HOUSE_FONTS.sans, HOUSE_FONTS.mono),
    colors: {
      paper: "#0f1217",
      paper2: "#161b22",
      ink: "#e6edf3",
      ink2: "#9da7b3",
      ink3: "#8b949e",
      rule: "#30363d",
      mark: "#748ffc",
      markInk: "#91a7ff",
      add: [46, 160, 67, 0.18],
      addInk: "#3fb950",
      del: [248, 81, 73, 0.17],
      delInk: "#ff7b72",
    },
    syntax: {
      fg: "#e6edf3",
      dim: "#9da7b3",
      faint: "#8b949e",
      kw: "#ff7b72",
      str: "#a5d6ff",
      num: "#79c0ff",
      type: "#ffa657",
      fn: "#d2a8ff",
    },
  },
];

// ── color math ──────────────────────────────────────────────────

const rgb = (h: Hex): [number, number, number] => [
  Number.parseInt(h.slice(1, 3), 16),
  Number.parseInt(h.slice(3, 5), 16),
  Number.parseInt(h.slice(5, 7), 16),
];
const hex = (c: number[]): Hex =>
  `#${c
    .map((v) =>
      Math.round(Math.max(0, Math.min(255, v)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;

export function over(bg: Hex, [r, g, b, a]: Rgba): Hex {
  const base = rgb(bg);
  return hex([base[0] * (1 - a) + r * a, base[1] * (1 - a) + g * a, base[2] * (1 - a) + b * a]);
}

function luminance(h: Hex): number {
  const [r, g, b] = rgb(h).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: Hex, b: Hex): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

/** Moves a color toward black (light themes) or white (dark ones) until it reads on every background. */
export function ensureContrast(color: Hex, backgrounds: Hex[], dark: boolean, target = 4.52): Hex {
  const toward = dark ? [255, 255, 255] : [0, 0, 0];
  const base = rgb(color);
  for (let t = 0; t <= 1.0001; t += 0.02) {
    const c = hex(base.map((v, i) => v + (toward[i]! - v) * t));
    if (backgrounds.every((bg) => contrast(c, bg) >= target)) return c;
  }
  return dark ? "#ffffff" : "#000000";
}

const MARK_WASH = 0.1;

/** The backgrounds text must read on, for one theme. */
export function backgroundsOf(t: ThemeDef) {
  const { paper, paper2, add, del, mark } = t.colors;
  const wash: Rgba = [...rgb(mark), MARK_WASH];
  return {
    plain: [paper, paper2],
    code: [
      paper,
      paper2,
      over(paper, add),
      over(paper, del),
      over(paper2, add),
      over(paper2, del),
      over(paper, wash),
    ],
  };
}

/** The theme's final colors (contrast-checked) as CSS custom properties. */
export function themeVars(t: ThemeDef): Record<string, string> {
  const bg = backgroundsOf(t);
  // secondary text also sits on diff rows (line numbers, +/− signs, labels)
  const text = (c: Hex) => ensureContrast(c, bg.code, t.dark);
  const code = (c: Hex) => ensureContrast(c, bg.code, t.dark);
  const c = t.colors;
  const [mr, mg, mb] = rgb(c.mark);
  const onMark = contrast("#ffffff", c.mark) >= contrast(c.paper, c.mark) ? "#ffffff" : c.paper;
  const rgba = ([r, g, b, a]: Rgba) => `rgb(${r} ${g} ${b} / ${a})`;
  // non-text marks (WCAG 1.4.11): 3:1 on what they sit on
  const markUi = ensureContrast(c.mark, bg.code, t.dark, 3);
  const vars: Record<string, string> = {
    "--font-serif": t.fonts.serif,
    "--font-sans": t.fonts.sans,
    "--font-mono": t.fonts.mono,
    "--paper": c.paper,
    "--paper-2": c.paper2,
    "--ink": text(c.ink),
    "--ink-2": text(c.ink2),
    "--ink-3": text(c.ink3),
    "--rule": c.rule,
    "--mark": c.mark,
    "--mark-ink": text(c.markInk),
    "--on-mark": dark(onMark, c.mark),
    "--mark-wash": `rgb(${mr} ${mg} ${mb} / ${MARK_WASH})`,
    "--mark-wash-strong": `rgb(${mr} ${mg} ${mb} / 0.2)`,
    "--before": text(c.ink3),
    "--diff-add": rgba(c.add),
    "--diff-add-ink": text(c.addInk),
    "--diff-del": rgba(c.del),
    "--diff-del-ink": text(c.delInk),
    // the focus ring: the accent, nudged to 3:1 on the page's backgrounds
    "--focus": ensureContrast(c.mark, bg.plain, t.dark, 3),
    // markers drawn on code (note numbers, the active line's edge): 3:1 on every code row
    "--mark-ui": markUi,
    "--on-mark-ui": readableOn(markUi),
    "--syn-bold": String(t.keywordWeight ?? 400),
  };
  for (const [k, v] of Object.entries(t.syntax)) vars[`--syn-${k}`] = code(v);
  return vars;

  // white or the paper on the accent, whichever reads better
  function dark(fg: Hex, bgc: Hex) {
    return contrast(fg, bgc) >= 4.5
      ? fg
      : contrast("#000000", bgc) > contrast("#ffffff", bgc)
        ? "#000000"
        : "#ffffff";
  }

  // text on a marker: the paper when it reads (4.5:1), else black or white
  function readableOn(bgc: Hex) {
    if (contrast(c.paper, bgc) >= 4.5) return c.paper;
    return contrast("#000000", bgc) > contrast("#ffffff", bgc) ? "#000000" : "#ffffff";
  }
}

/** A theme's three font families, by first name ("Newsreader Variable", …). */
export function themeFamilies(t: ThemeDef): string[] {
  return [t.fonts.serif, t.fonts.sans, t.fonts.mono].map(
    (stack) => /^"([^"]+)"/.exec(stack)?.[1] ?? stack,
  );
}

/**
 * The themes an offline page can show as designed: those set in the same
 * three fonts as the theme it was exported in (only its fonts are inside the
 * file), plus "system" (Auto) when both Paper and Ink are among them.
 */
export function themesWithFontsOf(id: string): string[] {
  const of = THEMES.find((t) => t.id === id) ?? THEMES[0]!;
  const key = themeFamilies(of).join("|");
  const ids = THEMES.filter((t) => themeFamilies(t).join("|") === key).map((t) => t.id);
  return ids.includes("light") && ids.includes("dark") ? ["system", ...ids] : ids;
}

const block = (sel: string, t: ThemeDef) =>
  `${sel}{${Object.entries(themeVars(t))
    .map(([k, v]) => `${k}:${v}`)
    .join(";")};color-scheme:${t.dark ? "dark" : "light"}}`;

/** All theme CSS: "Auto" follows the system between Paper and Ink. */
export function themesCss(): string {
  const day = THEMES.find((t) => t.id === "light")!;
  const night = THEMES.find((t) => t.id === "dark")!;
  return [
    block(":root", day),
    `@media (prefers-color-scheme: dark){${block(":root:not([data-theme])", night)}}`,
    ...THEMES.map((t) => block(`:root[data-theme="${t.id}"]`, t)),
  ].join("\n");
}

export function installThemes() {
  if (typeof document === "undefined") return;
  let el = document.getElementById("himyc-themes");
  if (!el) {
    el = document.createElement("style");
    el.id = "himyc-themes";
    document.head.appendChild(el);
  }
  el.textContent = themesCss();
}
