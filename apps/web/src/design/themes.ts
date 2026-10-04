/**
 * UI themes: each has its own palette and its own trio of open-source fonts.
 * Palettes take their colors from well-known open-source editor themes
 * (credited per theme). Text colors are checked — and nudged if needed — so
 * every theme keeps WCAG AA (4.5:1) on its backgrounds, diff tints included.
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
  serif: (f: string) => `"${f}", Georgia, "Iowan Old Style", serif`,
  sans: (f: string) => `"${f}", "Helvetica Neue", Arial, sans-serif`,
  mono: (f: string) => `"${f}", ui-monospace, "SF Mono", Menlo, monospace`,
};
const fonts = (serif: string, sans: string, mono: string) => ({
  serif: F.serif(serif),
  sans: F.sans(sans),
  mono: F.mono(mono),
});

export const THEMES: ThemeDef[] = [
  {
    id: "light",
    name: "Paper",
    credit: "The house theme (day)",
    dark: false,
    fonts: fonts(HOUSE_FONTS.serif, HOUSE_FONTS.sans, HOUSE_FONTS.mono),
    colors: {
      paper: "#f6f2ea",
      paper2: "#efe9de",
      ink: "#1b1a17",
      ink2: "#5d5a53",
      ink3: "#68635a",
      rule: "#ddd6c8",
      mark: "#c8411a",
      markInk: "#a83614",
      add: [46, 125, 76, 0.12],
      addInk: "#2a6b43",
      del: [176, 52, 52, 0.1],
      delInk: "#9a3030",
    },
    syntax: {
      fg: "#1b1a17",
      dim: "#625e56",
      faint: "#68635a",
      kw: "#1b1a17",
      str: "#4a583d",
      num: "#6b5a3c",
      type: "#3d4a5c",
      fn: "#1b1a17",
    },
    keywordWeight: 650,
  },
  {
    id: "dark",
    name: "Ink",
    credit: "The house theme (night)",
    dark: true,
    fonts: fonts(HOUSE_FONTS.serif, HOUSE_FONTS.sans, HOUSE_FONTS.mono),
    colors: {
      paper: "#15140f",
      paper2: "#1d1c16",
      ink: "#ece6da",
      ink2: "#aaa395",
      ink3: "#9a9488",
      rule: "#34312a",
      mark: "#ff7a4d",
      markInk: "#ff8f68",
      add: [92, 184, 125, 0.13],
      addInk: "#79c995",
      del: [230, 100, 100, 0.12],
      delInk: "#ec8b8b",
    },
    syntax: {
      fg: "#ece6da",
      dim: "#a19b8f",
      faint: "#9a9488",
      kw: "#ece6da",
      str: "#a9b796",
      num: "#c9b288",
      type: "#a7b6c9",
      fn: "#ece6da",
    },
    keywordWeight: 650,
  },
  {
    id: "solarized-light",
    name: "Solarized Light",
    credit: "Solarized by Ethan Schoonover (MIT)",
    dark: false,
    fonts: fonts("Source Serif 4 Variable", "Source Sans 3 Variable", "Source Code Pro Variable"),
    colors: {
      paper: "#fdf6e3",
      paper2: "#eee8d5",
      ink: "#073642",
      ink2: "#586e75",
      ink3: "#657b83",
      rule: "#e2dbc4",
      mark: "#cb4b16",
      markInk: "#cb4b16",
      add: [133, 153, 0, 0.16],
      addInk: "#859900",
      del: [220, 50, 47, 0.13],
      delInk: "#dc322f",
    },
    syntax: {
      fg: "#586e75",
      dim: "#657b83",
      faint: "#93a1a1",
      kw: "#859900",
      str: "#2aa198",
      num: "#d33682",
      type: "#b58900",
      fn: "#268bd2",
    },
  },
  {
    id: "solarized-dark",
    name: "Solarized Dark",
    credit: "Solarized by Ethan Schoonover (MIT)",
    dark: true,
    fonts: fonts("Literata Variable", "Work Sans Variable", "Fira Code Variable"),
    colors: {
      paper: "#002b36",
      paper2: "#073642",
      ink: "#eee8d5",
      ink2: "#93a1a1",
      ink3: "#839496",
      rule: "#0e4352",
      mark: "#cb4b16",
      markInk: "#e0712f",
      add: [133, 153, 0, 0.18],
      addInk: "#9fb300",
      del: [220, 50, 47, 0.18],
      delInk: "#ff6e6a",
    },
    syntax: {
      fg: "#93a1a1",
      dim: "#839496",
      faint: "#586e75",
      kw: "#859900",
      str: "#2aa198",
      num: "#d33682",
      type: "#b58900",
      fn: "#268bd2",
    },
  },
  {
    id: "dracula",
    name: "Dracula",
    credit: "Dracula by Zeno Rocha (MIT)",
    dark: true,
    fonts: fonts("Fraunces Variable", "Inter Variable", "Victor Mono Variable"),
    colors: {
      paper: "#282a36",
      paper2: "#21222c",
      ink: "#f8f8f2",
      ink2: "#c3c5d4",
      ink3: "#a3a8c3",
      rule: "#44475a",
      mark: "#ff79c6",
      markInk: "#ff79c6",
      add: [80, 250, 123, 0.12],
      addInk: "#50fa7b",
      del: [255, 85, 85, 0.14],
      delInk: "#ff6e6e",
    },
    syntax: {
      fg: "#f8f8f2",
      dim: "#c3c5d4",
      faint: "#6272a4",
      kw: "#ff79c6",
      str: "#f1fa8c",
      num: "#bd93f9",
      type: "#8be9fd",
      fn: "#50fa7b",
    },
  },
  {
    id: "nord",
    name: "Nord",
    credit: "Nord by Arctic Ice Studio (MIT)",
    dark: true,
    fonts: fonts("IBM Plex Serif", "IBM Plex Sans Variable", "IBM Plex Mono"),
    colors: {
      paper: "#2e3440",
      paper2: "#3b4252",
      ink: "#eceff4",
      ink2: "#d8dee9",
      ink3: "#aab4c6",
      rule: "#434c5e",
      mark: "#88c0d0",
      markInk: "#88c0d0",
      add: [163, 190, 140, 0.16],
      addInk: "#a3be8c",
      del: [191, 97, 106, 0.2],
      delInk: "#e08a93",
    },
    syntax: {
      fg: "#d8dee9",
      dim: "#81a1c1",
      faint: "#616e88",
      kw: "#81a1c1",
      str: "#a3be8c",
      num: "#b48ead",
      type: "#8fbcbb",
      fn: "#88c0d0",
    },
  },
  {
    id: "gruvbox-dark",
    name: "Gruvbox",
    credit: "Gruvbox by Pavel Pertsev (MIT)",
    dark: true,
    fonts: fonts("EB Garamond Variable", "Karla Variable", "Commit Mono"),
    colors: {
      paper: "#282828",
      paper2: "#32302f",
      ink: "#ebdbb2",
      ink2: "#d5c4a1",
      ink3: "#a89984",
      rule: "#3c3836",
      mark: "#fe8019",
      markInk: "#fe8019",
      add: [184, 187, 38, 0.15],
      addInk: "#b8bb26",
      del: [251, 73, 52, 0.15],
      delInk: "#fb4934",
    },
    syntax: {
      fg: "#ebdbb2",
      dim: "#a89984",
      faint: "#928374",
      kw: "#fb4934",
      str: "#b8bb26",
      num: "#d3869b",
      type: "#fabd2f",
      fn: "#8ec07c",
    },
  },
  {
    id: "monokai",
    name: "Monokai",
    credit: "Monokai by Wimer Hazenberg (as shipped in VS Code, MIT)",
    dark: true,
    fonts: fonts("Crimson Pro Variable", "Manrope Variable", "Red Hat Mono Variable"),
    colors: {
      paper: "#272822",
      paper2: "#1e1f1c",
      ink: "#f8f8f2",
      ink2: "#cfcfc2",
      ink3: "#a59f85",
      rule: "#3e3d32",
      mark: "#f92672",
      markInk: "#ff5c93",
      add: [166, 226, 46, 0.14],
      addInk: "#a6e22e",
      del: [249, 38, 114, 0.16],
      delInk: "#ff6188",
    },
    syntax: {
      fg: "#f8f8f2",
      dim: "#cfcfc2",
      faint: "#88846f",
      kw: "#f92672",
      str: "#e6db74",
      num: "#ae81ff",
      type: "#66d9ef",
      fn: "#a6e22e",
    },
  },
  {
    id: "one-dark",
    name: "One Dark",
    credit: "One Dark from Atom (MIT)",
    dark: true,
    fonts: fonts("Lora Variable", "Nunito Sans Variable", "Roboto Mono Variable"),
    colors: {
      paper: "#282c34",
      paper2: "#21252b",
      ink: "#dcdfe4",
      ink2: "#abb2bf",
      ink3: "#8b93a1",
      rule: "#3a3f4b",
      mark: "#61afef",
      markInk: "#61afef",
      add: [152, 195, 121, 0.14],
      addInk: "#98c379",
      del: [224, 108, 117, 0.16],
      delInk: "#e06c75",
    },
    syntax: {
      fg: "#abb2bf",
      dim: "#8b93a1",
      faint: "#7f848e",
      kw: "#c678dd",
      str: "#98c379",
      num: "#d19a66",
      type: "#e5c07b",
      fn: "#61afef",
    },
  },
  {
    id: "github-light",
    name: "GitHub Light",
    credit: "GitHub's VS Code theme (MIT)",
    dark: false,
    fonts: fonts("Noto Serif Variable", "Public Sans Variable", "Geist Mono Variable"),
    colors: {
      paper: "#ffffff",
      paper2: "#f6f8fa",
      ink: "#1f2328",
      ink2: "#59636e",
      ink3: "#6e7781",
      rule: "#d1d9e0",
      mark: "#0969da",
      markInk: "#0969da",
      add: [46, 160, 67, 0.13],
      addInk: "#1a7f37",
      del: [207, 34, 46, 0.11],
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
    id: "tokyo-night",
    name: "Tokyo Night",
    credit: "Tokyo Night by enkia (MIT)",
    dark: true,
    fonts: fonts("Spectral", "Space Grotesk Variable", "Space Mono"),
    colors: {
      paper: "#1a1b26",
      paper2: "#16161e",
      ink: "#c0caf5",
      ink2: "#a9b1d6",
      ink3: "#8890b8",
      rule: "#292e42",
      mark: "#7aa2f7",
      markInk: "#7aa2f7",
      add: [158, 206, 106, 0.14],
      addInk: "#9ece6a",
      del: [247, 118, 142, 0.15],
      delInk: "#f7768e",
    },
    syntax: {
      fg: "#c0caf5",
      dim: "#89ddff",
      faint: "#565f89",
      kw: "#bb9af7",
      str: "#9ece6a",
      num: "#ff9e64",
      type: "#2ac3de",
      fn: "#7aa2f7",
    },
  },
  {
    id: "catppuccin-latte",
    name: "Catppuccin Latte",
    credit: "Catppuccin (MIT)",
    dark: false,
    fonts: fonts("Bitter Variable", "Figtree Variable", "Martian Mono Variable"),
    colors: {
      paper: "#eff1f5",
      paper2: "#e6e9ef",
      ink: "#4c4f69",
      ink2: "#5c5f77",
      ink3: "#6c6f85",
      rule: "#ccd0da",
      mark: "#8839ef",
      markInk: "#8839ef",
      add: [64, 160, 43, 0.14],
      addInk: "#40a02b",
      del: [210, 15, 57, 0.11],
      delInk: "#d20f39",
    },
    syntax: {
      fg: "#4c4f69",
      dim: "#7c7f93",
      faint: "#9ca0b0",
      kw: "#8839ef",
      str: "#40a02b",
      num: "#fe640b",
      type: "#df8e1d",
      fn: "#1e66f5",
    },
  },
  {
    id: "catppuccin-mocha",
    name: "Catppuccin Mocha",
    credit: "Catppuccin (MIT)",
    dark: true,
    fonts: fonts("Alegreya Variable", "Outfit Variable", "Inconsolata Variable"),
    colors: {
      paper: "#1e1e2e",
      paper2: "#181825",
      ink: "#cdd6f4",
      ink2: "#bac2de",
      ink3: "#a6adc8",
      rule: "#313244",
      mark: "#cba6f7",
      markInk: "#cba6f7",
      add: [166, 227, 161, 0.13],
      addInk: "#a6e3a1",
      del: [243, 139, 168, 0.14],
      delInk: "#f38ba8",
    },
    syntax: {
      fg: "#cdd6f4",
      dim: "#9399b2",
      faint: "#6c7086",
      kw: "#cba6f7",
      str: "#a6e3a1",
      num: "#fab387",
      type: "#f9e2af",
      fn: "#89b4fa",
    },
  },
  {
    id: "rose-pine",
    name: "Rosé Pine",
    credit: "Rosé Pine (MIT)",
    dark: true,
    fonts: fonts("Vollkorn Variable", "DM Sans Variable", "DM Mono"),
    colors: {
      paper: "#191724",
      paper2: "#1f1d2e",
      ink: "#e0def4",
      ink2: "#c4c0dc",
      ink3: "#908caa",
      rule: "#26233a",
      mark: "#ebbcba",
      markInk: "#ebbcba",
      add: [156, 207, 216, 0.13],
      addInk: "#9ccfd8",
      del: [235, 111, 146, 0.14],
      delInk: "#eb6f92",
    },
    syntax: {
      fg: "#e0def4",
      dim: "#908caa",
      faint: "#6e6a86",
      kw: "#31748f",
      str: "#f6c177",
      num: "#ebbcba",
      type: "#9ccfd8",
      fn: "#c4a7e7",
    },
  },
  {
    id: "ayu-light",
    name: "Ayu Light",
    credit: "Ayu by dempfi (MIT)",
    dark: false,
    fonts: fonts("Petrona Variable", "Plus Jakarta Sans Variable", "Fira Code Variable"),
    colors: {
      paper: "#fcfcfc",
      paper2: "#f3f4f5",
      ink: "#3d4148",
      ink2: "#5c6166",
      ink3: "#787b80",
      rule: "#e7e8e9",
      mark: "#fa8d3e",
      markInk: "#c25f12",
      add: [108, 191, 67, 0.14],
      addInk: "#6cbf43",
      del: [255, 115, 131, 0.14],
      delInk: "#ff7383",
    },
    syntax: {
      fg: "#5c6166",
      dim: "#787b80",
      faint: "#adaeb1",
      kw: "#fa8d3e",
      str: "#86b300",
      num: "#a37acc",
      type: "#399ee6",
      fn: "#f2ae49",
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
