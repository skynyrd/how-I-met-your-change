import type { HighlighterGeneric, ThemedToken, ThemeRegistrationRaw } from "shiki";
import { LANGS, mergeTokens, SYNTAX_CLASSES, type SyntaxClass, type Tok } from "./syntax";

/**
 * Shiki itself (D11.1): run in the highlight worker, or on the main thread
 * only when no worker can run (tests, a failed worker). Both call
 * `highlightCode`, so both give the same tokens.
 *
 * One Shiki theme whose colors are sentinels for token classes. Tokens carry
 * the class, and CSS colors them with `var(--syn-<class>)` (code/syntax.css)
 * — so every UI theme (design/themes.ts) styles code without re-highlighting.
 */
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

let shiki: Promise<typeof import("shiki")> | null = null;
let highlighter: Promise<HighlighterGeneric<string, string>> | null = null;
const loaded = new Map<string, Promise<void>>();

const loadShiki = () => {
  shiki ??= import("shiki");
  return shiki;
};

/** Shiki with the Oniguruma (WebAssembly) engine, grammars loaded on first use. */
function getHighlighter() {
  highlighter ??= loadShiki().then(
    ({ createHighlighter }) =>
      createHighlighter({ themes: [SEMANTIC], langs: [] }) as Promise<
        HighlighterGeneric<string, string>
      >,
  );
  return highlighter;
}

/**
 * Tokens for a block of code in a Shiki language (`shikiLang`), one array
 * per line, merged (`mergeTokens`); null for a language Shiki does not know.
 */
export async function highlightCode(code: string, lang: string): Promise<Tok[][] | null> {
  if (!lang || lang === "text") return null;
  if (!Object.hasOwn(LANGS, lang) && !Object.values(LANGS).includes(lang)) {
    const { bundledLanguages } = await loadShiki();
    if (!Object.hasOwn(bundledLanguages, lang)) return null;
  }
  const h = await getHighlighter();
  let load = loaded.get(lang);
  if (!load) {
    load = h.loadLanguage(lang as never);
    loaded.set(lang, load);
  }
  await load;
  const { tokens } = h.codeToTokens(code, { lang, theme: "himyc-semantic" });
  return tokens.map((line: ThemedToken[]) =>
    mergeTokens(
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
    ),
  );
}
