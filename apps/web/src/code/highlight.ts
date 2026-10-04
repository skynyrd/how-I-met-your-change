import { useEffect, useState } from "react";
import type { HighlighterGeneric, ThemedToken, ThemeRegistrationRaw } from "shiki";

/**
 * One Shiki theme whose colors are sentinels for token classes. Tokens carry
 * the class, and CSS colors them with `var(--syn-<class>)` — so every UI
 * theme (design/themes.ts) styles code without re-highlighting.
 */
export const SYNTAX_CLASSES = ["fg", "dim", "faint", "kw", "str", "num", "type", "fn"] as const;
export type SyntaxClass = (typeof SYNTAX_CLASSES)[number];

const SENTINEL = Object.fromEntries(
  SYNTAX_CLASSES.map((c, i) => [c, `#0000${(i + 1).toString(16).padStart(2, "0")}`]),
) as Record<SyntaxClass, string>;
const CLASS_OF = new Map(SYNTAX_CLASSES.map((c) => [SENTINEL[c], c]));

const SEMANTIC: ThemeRegistrationRaw = {
  name: "himyc-semantic",
  type: "light",
  colors: { "editor.foreground": SENTINEL.fg, "editor.background": "#00000000" },
  settings: [
    { settings: { foreground: SENTINEL.fg } },
    {
      scope: ["comment", "punctuation.definition.comment"],
      settings: { foreground: SENTINEL.faint, fontStyle: "italic" },
    },
    {
      scope: ["keyword", "storage", "storage.type", "keyword.operator.new", "keyword.control"],
      settings: { foreground: SENTINEL.kw, fontStyle: "bold" },
    },
    {
      scope: ["string", "string.template", "punctuation.definition.string"],
      settings: { foreground: SENTINEL.str },
    },
    {
      scope: ["constant.numeric", "constant.language", "constant.character"],
      settings: { foreground: SENTINEL.num },
    },
    {
      scope: ["entity.name.type", "support.type", "entity.name.class", "support.class"],
      settings: { foreground: SENTINEL.type },
    },
    {
      scope: ["entity.name.function", "support.function", "meta.function-call"],
      settings: { foreground: SENTINEL.fn },
    },
    {
      scope: ["punctuation", "meta.brace", "keyword.operator"],
      settings: { foreground: SENTINEL.dim },
    },
    { scope: ["variable.parameter"], settings: { foreground: SENTINEL.fg, fontStyle: "italic" } },
  ],
};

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

let shiki: Promise<typeof import("shiki")> | null = null;
let highlighter: Promise<HighlighterGeneric<string, string>> | null = null;
const loaded = new Set<string>();

const loadShiki = () => {
  shiki ??= import("shiki");
  return shiki;
};

async function getHighlighter() {
  if (!highlighter)
    highlighter = loadShiki().then(
      ({ createHighlighter }) =>
        createHighlighter({ themes: [SEMANTIC], langs: [] }) as Promise<
          HighlighterGeneric<string, string>
        >,
    );
  return highlighter;
}

/** The Shiki id for an inventory language id (most are the same: dart, proto, scala…). */
const shikiLang = (language: string) => LANGS[language] ?? language;

export type Tok = {
  content: string;
  cls: SyntaxClass;
  bold?: boolean;
  italic?: boolean;
};

const cache = new Map<string, Tok[][]>();

export async function tokenize(code: string, language: string): Promise<Tok[][] | null> {
  const lang = shikiLang(language);
  if (!lang || lang === "text") return null;
  const key = `${lang}\u0000${code}`;
  const hit = cache.get(key);
  if (hit) return hit;
  if (!LANGS[language] && !Object.hasOwn((await loadShiki()).bundledLanguages, lang)) return null;
  const h = await getHighlighter();
  if (!loaded.has(lang)) {
    await h.loadLanguage(lang as never);
    loaded.add(lang);
  }
  const { tokens } = h.codeToTokens(code, { lang, theme: "himyc-semantic" });
  const out = tokens.map((line: ThemedToken[]) =>
    line.map((t) => {
      const fs = Number(t.fontStyle ?? 0);
      const tok: Tok = {
        content: t.content,
        cls: CLASS_OF.get(t.color?.toLowerCase() ?? "") ?? "fg",
      };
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
    () => cache.get(`${shikiLang(language)}\u0000${code}`) ?? null,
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
