import { useEffect, useState } from "react";
import { keepCodeFacesWarm } from "./codeFonts";
import { createDelivery, nextFrame } from "./delivery";
import { highlightOffThread } from "./highlightClient";
import { SYNTAX_CLASSES, shikiLang, type Tok } from "./syntax";

export { SYNTAX_CLASSES, type SyntaxClass, type Tok } from "./syntax";

/**
 * Syntax highlighting (D11.1). Shiki runs in a worker (code/highlight.worker.ts);
 * only when no worker can run (tests, a failed worker) does it run here, on
 * the main thread. Tokens carry a class (code/syntax.ts), which code/syntax.css
 * colors with the theme's `--syn-*` variables. The offline page highlights
 * from precomputed tokens only (below).
 */

keepCodeFacesWarm();

const cache = new Map<string, Tok[][]>();
/** Requests in flight, shared by every view of the same code. */
const inflight = new Map<string, Promise<Tok[][] | null>>();
/** Languages Shiki does not know (asked once). */
const unknown = new Set<string>();

let mainThread: Promise<typeof import("./tokenizer")> | null = null;
const onMainThread = async (code: string, lang: string) => {
  mainThread ??= import("./tokenizer");
  return (await mainThread).highlightCode(code, lang);
};

/**
 * Requests made in one task (one render's effects) share a generation;
 * later generations — the view the reader just opened — are highlighted and
 * delivered first.
 */
let generation = 0;
let generationOpen = false;
function currentGeneration() {
  if (!generationOpen) {
    generationOpen = true;
    generation++;
    setTimeout(() => {
      generationOpen = false;
    }, 0);
  }
  return generation;
}

async function highlight(code: string, lang: string): Promise<Tok[][] | null> {
  const off = highlightOffThread(code, lang, currentGeneration());
  if (off) {
    try {
      return await off;
    } catch {
      // the worker failed: highlight here instead
    }
  }
  return onMainThread(code, lang);
}

const keyOf = (code: string, language: string) => `${shikiLang(language)}\u0000${code}`;

/** Code no highlighter will color: no language, plain text, or one Shiki does not know. */
const plain = (language: string) => {
  const lang = shikiLang(language);
  return !lang || lang === "text" || unknown.has(lang);
};

export async function tokenize(code: string, language: string): Promise<Tok[][] | null> {
  if (precomputed) return fromPrecomputed(code, language);
  const lang = shikiLang(language);
  if (plain(language)) return null;
  const key = keyOf(code, language);
  const hit = cache.get(key);
  if (hit) return hit;
  let pending = inflight.get(key);
  if (!pending) {
    pending = highlight(code, lang).finally(() => inflight.delete(key));
    inflight.set(key, pending);
  }
  const out = await pending;
  if (out) cache.set(key, out);
  else unknown.add(lang);
  return out;
}

/** Tokens already at hand: precomputed, or highlighted before. */
const peek = (code: string, language: string): Tok[][] | null =>
  precomputed ? fromPrecomputed(code, language) : (cache.get(keyOf(code, language)) ?? null);

/** About eight blocks' tokens per frame (code/delivery.ts). */
const deliver = createDelivery({ perFrame: 8, nextFrame });

/** Tokens for a list of lines, or null while loading / for unknown languages. */
export function useTokens(lines: string[], language: string): Tok[][] | null {
  const code = lines.join("\n");
  const [state, setState] = useState(() => ({ code, language, tokens: peek(code, language) }));
  useEffect(() => {
    const ready = peek(code, language);
    if (ready) {
      setState((s) =>
        s.code === code && s.language === language && s.tokens
          ? s
          : { code, language, tokens: ready },
      );
      return;
    }
    // nothing will arrive: no highlighter for this code (or the offline
    // page's table has no colors for it) — no delivery to wait for
    if (precomputed || plain(language)) return;
    let alive = true;
    const generation = currentGeneration();
    const settle = (tokens: Tok[][] | null) =>
      deliver({
        generation,
        alive: () => alive,
        run: () =>
          setState((s) =>
            s.code === code && s.language === language && s.tokens === tokens
              ? s
              : { code, language, tokens },
          ),
      });
    tokenize(code, language).then(settle, () => settle(null));
    return () => {
      alive = false;
    };
  }, [code, language]);
  return state.code === code && state.language === language ? state.tokens : peek(code, language);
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
