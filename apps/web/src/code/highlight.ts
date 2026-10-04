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
  if (precomputed) return fromPrecomputed(code, language);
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
  const [tokens, setTokens] = useState<Tok[][] | null>(() =>
    precomputed
      ? fromPrecomputed(code, language)
      : (cache.get(`${shikiLang(language)}\u0000${code}`) ?? null),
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

// ── precomputed tokens (Epic 16, D16.3) ─────────────────────────────
// The offline page ships no Shiki: the exporting reader tokenizes every diff
// line with the code above and embeds the result; the page looks lines up.

const BOLD = 16;
const ITALIC = 32;

/**
 * inventory language id → line text → runs of [length, style, …]
 * (style = class index | BOLD | ITALIC). Keyed like the files, not like Shiki,
 * so the page needs no knowledge of which languages Shiki knows.
 */
type TokenTable = Record<string, Record<string, number[]>>;

let precomputed: {
  exact: Map<string, Map<string, number[]>>;
  /** by the line without its indentation (the reader may dedent code) */
  trimmed: Map<string, Map<string, string>>;
} | null = null;

function encode(line: Tok[]): number[] {
  const out: number[] = [];
  for (const t of line) {
    if (!t.content) continue;
    const style = SYNTAX_CLASSES.indexOf(t.cls) | (t.bold ? BOLD : 0) | (t.italic ? ITALIC : 0);
    if (out.length && out[out.length - 1] === style) out[out.length - 2]! += t.content.length;
    else out.push(t.content.length, style);
  }
  return out;
}

function decode(text: string, runs: number[]): Tok[] | null {
  const out: Tok[] = [];
  let at = 0;
  for (let i = 0; i + 1 < runs.length; i += 2) {
    const len = runs[i]!;
    const style = runs[i + 1]!;
    const tok: Tok = { content: text.slice(at, at + len), cls: SYNTAX_CLASSES[style & 15] ?? "fg" };
    if (style & BOLD) tok.bold = true;
    if (style & ITALIC) tok.italic = true;
    out.push(tok);
    at += len;
  }
  return at === text.length ? out : null;
}

function lookup(text: string, lang: string): Tok[] | null {
  const exact = precomputed?.exact.get(lang)?.get(text);
  if (exact) return decode(text, exact);
  // a dedented (or re-indented) copy of a known line keeps its colors
  const body = text.trimStart();
  const original = body ? precomputed?.trimmed.get(lang)?.get(body) : undefined;
  if (original === undefined) return null;
  const toks = decode(original, precomputed!.exact.get(lang)!.get(original)!);
  if (!toks) return null;
  let skip = original.length - body.length;
  const rest: Tok[] = [];
  for (const t of toks) {
    if (skip >= t.content.length) {
      skip -= t.content.length;
      continue;
    }
    rest.push(skip ? { ...t, content: t.content.slice(skip) } : t);
    skip = 0;
  }
  const indent = text.slice(0, text.length - body.length);
  return indent ? [{ content: indent, cls: "fg" }, ...rest] : rest;
}

function fromPrecomputed(code: string, language: string): Tok[][] | null {
  if (!precomputed?.exact.has(language)) return null;
  return code
    .split("\n")
    .map((text) => lookup(text, language) ?? (text ? [{ content: text, cls: "fg" }] : []));
}

/** The offline page: highlight from these tokens only, never load Shiki. */
export function installPrecomputedTokens(table: TokenTable) {
  const exact = new Map<string, Map<string, number[]>>();
  const trimmed = new Map<string, Map<string, string>>();
  for (const [lang, lines] of Object.entries(table)) {
    const e = new Map(Object.entries(lines));
    const t = new Map<string, string>();
    for (const text of e.keys()) {
      const body = text.trimStart();
      if (body && !t.has(body)) t.set(body, text);
    }
    exact.set(lang, e);
    trimmed.set(lang, t);
  }
  precomputed = { exact, trimmed };
}

/**
 * Tokens for export: each block is highlighted as a whole (so multi-line
 * strings and comments color right), then stored per line. Plain lines are
 * left out — the page shows them plain anyway.
 */
export async function precomputeTokens(
  blocks: { language: string; lines: string[] }[],
): Promise<TokenTable> {
  // Maps, not objects: a line of code may well read "constructor" or "__proto__"
  const out = new Map<string, Map<string, number[]>>();
  for (const [i, b] of blocks.entries()) {
    if (!b.language || !b.lines.length) continue;
    // big changes: let the page paint its progress now and then
    if (i % 25 === 24) await new Promise((r) => setTimeout(r, 0));
    const toks = await tokenize(b.lines.join("\n"), b.language);
    if (!toks) continue;
    const table = out.get(b.language) ?? new Map<string, number[]>();
    out.set(b.language, table);
    b.lines.forEach((text, i) => {
      const line = toks[i];
      if (!line || !text || table.has(text)) return;
      const runs = encode(line);
      if (runs.length === 2 && runs[1] === 0) return; // all plain
      table.set(text, runs);
    });
  }
  return Object.fromEntries([...out].map(([lang, t]) => [lang, Object.fromEntries(t)]));
}
