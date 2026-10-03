import { useEffect, useState } from "react";
import type { HighlighterGeneric, ThemedToken, ThemeRegistrationRaw } from "shiki";

/**
 * Low-chroma, ink-weighted Shiki themes (Epic 08 "Color"): syntax is set
 * mostly with weight and tone, so the mark color stays the strongest signal.
 */
function theme(
  name: string,
  c: { fg: string; dim: string; faint: string; kw: string; str: string; num: string; type: string },
): ThemeRegistrationRaw {
  return {
    name,
    type: name.endsWith("night") ? "dark" : "light",
    colors: { "editor.foreground": c.fg, "editor.background": "#00000000" },
    settings: [
      { settings: { foreground: c.fg } },
      {
        scope: ["comment", "punctuation.definition.comment"],
        settings: { foreground: c.faint, fontStyle: "italic" },
      },
      {
        scope: ["keyword", "storage", "storage.type", "keyword.operator.new", "keyword.control"],
        settings: { foreground: c.kw, fontStyle: "bold" },
      },
      {
        scope: ["string", "string.template", "punctuation.definition.string"],
        settings: { foreground: c.str },
      },
      {
        scope: ["constant.numeric", "constant.language", "constant.character"],
        settings: { foreground: c.num },
      },
      {
        scope: ["entity.name.type", "support.type", "entity.name.class", "support.class"],
        settings: { foreground: c.type },
      },
      {
        scope: ["entity.name.function", "support.function", "meta.function-call"],
        settings: { foreground: c.fg },
      },
      { scope: ["punctuation", "meta.brace", "keyword.operator"], settings: { foreground: c.dim } },
      { scope: ["variable.parameter"], settings: { foreground: c.fg, fontStyle: "italic" } },
    ],
  };
}

const DAY = theme("himyc-day", {
  fg: "#1b1a17",
  dim: "#625e56",
  faint: "#68635a",
  kw: "#1b1a17",
  str: "#4a583d",
  num: "#6b5a3c",
  type: "#3d4a5c",
});
const NIGHT = theme("himyc-night", {
  fg: "#ece6da",
  dim: "#a19b8f",
  faint: "#9a9488",
  kw: "#ece6da",
  str: "#a9b796",
  num: "#c9b288",
  type: "#a7b6c9",
});

const LANGS: Record<string, string> = {
  typescript: "typescript",
  tsx: "tsx",
  javascript: "javascript",
  jsx: "jsx",
  python: "python",
  go: "go",
  rust: "rust",
  java: "java",
  kotlin: "kotlin",
  ruby: "ruby",
  php: "php",
  csharp: "csharp",
  c: "c",
  cpp: "cpp",
  swift: "swift",
  sql: "sql",
  json: "json",
  jsonc: "jsonc",
  yaml: "yaml",
  toml: "toml",
  markdown: "markdown",
  css: "css",
  scss: "scss",
  html: "html",
  shellscript: "shellscript",
  docker: "docker",
};

let highlighter: Promise<HighlighterGeneric<string, string>> | null = null;
const loaded = new Set<string>();

async function getHighlighter() {
  if (!highlighter)
    highlighter = import("shiki").then(
      ({ createHighlighter }) =>
        createHighlighter({ themes: [DAY, NIGHT], langs: [] }) as Promise<
          HighlighterGeneric<string, string>
        >,
    );
  return highlighter;
}

export type Tok = {
  content: string;
  light?: string;
  dark?: string;
  bold?: boolean;
  italic?: boolean;
};

const cache = new Map<string, Tok[][]>();

export async function tokenize(code: string, language: string): Promise<Tok[][] | null> {
  const lang = LANGS[language];
  if (!lang) return null;
  const key = `${lang}\u0000${code}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const h = await getHighlighter();
  if (!loaded.has(lang)) {
    await h.loadLanguage(lang as never);
    loaded.add(lang);
  }
  const { tokens } = h.codeToTokens(code, {
    lang,
    themes: { light: "himyc-day", dark: "himyc-night" },
    defaultColor: false,
  });
  const out = tokens.map((line: ThemedToken[]) =>
    line.map((t) => {
      const style = (t.htmlStyle ?? {}) as Record<string, string>;
      const fs = Number(t.fontStyle ?? 0);
      const tok: Tok = { content: t.content };
      if (style["--shiki-light"]) tok.light = style["--shiki-light"];
      if (style["--shiki-dark"]) tok.dark = style["--shiki-dark"];
      if (fs & 2) tok.bold = true;
      if (fs & 1) tok.italic = true;
      return tok;
    }),
  );
  cache.set(key, out);
  return out;
}

/** Tokens for a list of lines, or null while loading / for unknown languages. */
export function useTokens(lines: string[], language: string): Tok[][] | null {
  const code = lines.join("\n");
  const [tokens, setTokens] = useState<Tok[][] | null>(
    () => cache.get(`${LANGS[language]}\u0000${code}`) ?? null,
  );
  useEffect(() => {
    let alive = true;
    tokenize(code, language)
      .then((t) => alive && setTokens(t))
      .catch(() => alive && setTokens(null));
    return () => {
      alive = false;
    };
  }, [code, language]);
  return tokens;
}
