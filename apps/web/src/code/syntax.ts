/**
 * Token types shared by the highlighter (main thread or worker) and the
 * views. Pure: no Shiki, no React — the worker and the offline page both
 * import it.
 */

export const SYNTAX_CLASSES = ["fg", "dim", "faint", "kw", "str", "num", "type", "fn"] as const;
export type SyntaxClass = (typeof SYNTAX_CLASSES)[number];

export type Tok = {
  content: string;
  cls: SyntaxClass;
  bold?: boolean;
  italic?: boolean;
};

/** Inventory language ids whose Shiki id differs or that are known without asking Shiki. */
export const LANGS: Record<string, string> = {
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

/** The Shiki id for an inventory language id (most are the same: dart, proto, scala…). */
export const shikiLang = (language: string) => LANGS[language] ?? language;

const sameStyle = (a: Tok, b: Tok) =>
  a.cls === b.cls && !a.bold === !b.bold && !a.italic === !b.italic;

const BLANK = /^\s+$/;

/**
 * Fewer, longer tokens for one line: empty tokens go, a run of whitespace
 * joins the token before it (or the one after it at the start of a line —
 * spaces show no color, and monospace bold or italic spaces are as wide),
 * and neighbours that share a style become one token. The text is unchanged.
 */
export function mergeTokens(line: readonly Tok[]): Tok[] {
  const out: Tok[] = [];
  let lead = "";
  for (const t of line) {
    if (!t.content) continue;
    const prev = out[out.length - 1];
    if (BLANK.test(t.content)) {
      if (prev) prev.content += t.content;
      else lead += t.content;
      continue;
    }
    if (prev && sameStyle(prev, t)) {
      prev.content += t.content;
      continue;
    }
    const tok: Tok = { content: lead + t.content, cls: t.cls };
    if (t.bold) tok.bold = true;
    if (t.italic) tok.italic = true;
    out.push(tok);
    lead = "";
  }
  if (lead) out.push({ content: lead, cls: "fg" });
  return out;
}
