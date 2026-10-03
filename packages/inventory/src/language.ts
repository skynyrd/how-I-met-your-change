/** Extension → language id (Shiki-compatible names where possible). */
const EXT: Record<string, string> = {
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "jsx",
  py: "python",
  pyi: "python",
  go: "go",
  rs: "rust",
  java: "java",
  kt: "kotlin",
  kts: "kotlin",
  scala: "scala",
  rb: "ruby",
  php: "php",
  cs: "csharp",
  c: "c",
  h: "c",
  cc: "cpp",
  cpp: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  hh: "cpp",
  swift: "swift",
  m: "objective-c",
  mm: "objective-cpp",
  dart: "dart",
  ex: "elixir",
  exs: "elixir",
  erl: "erlang",
  hs: "haskell",
  clj: "clojure",
  lua: "lua",
  r: "r",
  sql: "sql",
  sh: "shellscript",
  bash: "shellscript",
  zsh: "shellscript",
  ps1: "powershell",
  html: "html",
  htm: "html",
  vue: "vue",
  svelte: "svelte",
  css: "css",
  scss: "scss",
  less: "less",
  json: "json",
  jsonc: "jsonc",
  yaml: "yaml",
  yml: "yaml",
  toml: "toml",
  xml: "xml",
  md: "markdown",
  mdx: "mdx",
  rst: "rst",
  graphql: "graphql",
  gql: "graphql",
  proto: "proto",
  tf: "hcl",
  hcl: "hcl",
  dockerfile: "docker",
  gradle: "groovy",
  groovy: "groovy",
  zig: "zig",
  nix: "nix",
};

const NAMES: Record<string, string> = {
  dockerfile: "docker",
  makefile: "make",
  gemfile: "ruby",
  rakefile: "ruby",
  "cmakelists.txt": "cmake",
};

export function detectLanguage(path: string): string | undefined {
  const base = path.split("/").pop()!.toLowerCase();
  if (NAMES[base]) return NAMES[base];
  if (base.startsWith("dockerfile")) return "docker";
  const dot = base.lastIndexOf(".");
  if (dot < 0) return undefined;
  return EXT[base.slice(dot + 1)];
}

type CommentStyle = { line: string[]; block?: [string, string] };

const C_LIKE: CommentStyle = { line: ["//"], block: ["/*", "*/"] };
const HASH: CommentStyle = { line: ["#"] };

const COMMENTS: Record<string, CommentStyle> = {
  typescript: C_LIKE,
  tsx: C_LIKE,
  javascript: C_LIKE,
  jsx: C_LIKE,
  go: C_LIKE,
  rust: C_LIKE,
  java: C_LIKE,
  kotlin: C_LIKE,
  scala: C_LIKE,
  csharp: C_LIKE,
  c: C_LIKE,
  cpp: C_LIKE,
  swift: C_LIKE,
  dart: C_LIKE,
  php: { line: ["//", "#"], block: ["/*", "*/"] },
  css: { line: [], block: ["/*", "*/"] },
  scss: C_LIKE,
  less: C_LIKE,
  python: HASH,
  ruby: HASH,
  shellscript: HASH,
  yaml: HASH,
  toml: HASH,
  r: HASH,
  elixir: HASH,
  docker: HASH,
  make: HASH,
  hcl: { line: ["#", "//"], block: ["/*", "*/"] },
  sql: { line: ["--"], block: ["/*", "*/"] },
  lua: { line: ["--"] },
  haskell: { line: ["--"] },
  html: { line: [], block: ["<!--", "-->"] },
  xml: { line: [], block: ["<!--", "-->"] },
};

/** Heuristic: is this single line a comment (or blank) in the given language? */
export function isCommentLine(text: string, language: string | undefined): boolean {
  const t = text.trim();
  if (t === "") return true;
  const style = language ? COMMENTS[language] : undefined;
  if (!style) return false;
  if (style.line.some((p) => t.startsWith(p))) return true;
  if (style.block) {
    const [open, close] = style.block;
    if (t.startsWith(open) || t.endsWith(close)) return true;
    // continuation lines of /* … */ blocks conventionally start with "*"
    if (open === "/*" && (t.startsWith("* ") || t === "*")) return true;
  }
  return false;
}

const IMPORT_PATTERNS: Record<string, RegExp[]> = {
  typescript: [
    /^import\s/,
    /^export\s+(\*|\{[^}]*\})\s+from\s/,
    /^(const|let|var)\s+.+=\s*require\(/,
  ],
  javascript: [
    /^import\s/,
    /^export\s+(\*|\{[^}]*\})\s+from\s/,
    /^(const|let|var)\s+.+=\s*require\(/,
  ],
  python: [/^import\s/, /^from\s+\S+\s+import\s/],
  go: [/^import\s/, /^"[^"]+"$/, /^\w+\s+"[^"]+"$/, /^\)$/, /^import\s*\($/],
  rust: [/^use\s/, /^extern\s+crate\s/],
  java: [/^import\s/],
  kotlin: [/^import\s/],
  scala: [/^import\s/],
  csharp: [/^using\s[\w.]+;$/],
  ruby: [/^require(_relative)?\s/],
  php: [/^use\s/, /^(require|include)(_once)?\s/],
  swift: [/^import\s/],
  dart: [/^import\s/, /^export\s/],
  c: [/^#include\s/],
  cpp: [/^#include\s/],
  elixir: [/^(alias|import|require|use)\s/],
};
IMPORT_PATTERNS.tsx = IMPORT_PATTERNS.typescript!;
IMPORT_PATTERNS.jsx = IMPORT_PATTERNS.javascript!;

/** A line that is unambiguously an import statement. */
export function isStrictImportLine(text: string, language: string | undefined): boolean {
  const pats = language ? IMPORT_PATTERNS[language] : undefined;
  return !!pats && pats.some((p) => p.test(text.trim()));
}

/**
 * A line that can be part of an import block: a strict import, a blank line,
 * or a continuation of a multi-line specifier list (`  foo,`, `} from "x";`).
 * Only meaningful when the surrounding unit also contains a strict import.
 */
export function isImportLine(text: string, language: string | undefined): boolean {
  const t = text.trim();
  if (t === "") return true;
  if (!language || !IMPORT_PATTERNS[language]) return false;
  if (/^[\w$]+(\s+as\s+[\w$]+)?,?$/.test(t) || /^\}\s*from\s/.test(t)) return true;
  return isStrictImportLine(t, language);
}
