/**
 * RichText: a deliberately tiny Markdown subset (Epic 03, D3.4).
 *
 *   paragraphs (blank-line separated), "- " bullet lists,
 *   *em*, **strong**, `code`,
 *   {{ref:R5}}  {{concept:C3}}  {{claim:P2}}
 *
 * It is parsed into an AST and rendered as React nodes; it is never turned
 * into HTML strings (Epic 13: no dangerouslySetInnerHTML).
 */

export type TokenKind = "ref" | "concept" | "claim";

export type Inline =
  | { t: "text"; v: string }
  | { t: "code"; v: string }
  | { t: "em"; c: Inline[] }
  | { t: "strong"; c: Inline[] }
  | { t: "token"; kind: TokenKind; id: string };

export type RichBlock = { t: "p"; c: Inline[] } | { t: "ul"; items: Inline[][] };

const TOKEN_RE = /^\{\{(ref|concept|claim):([A-Za-z0-9.]+)\}\}/;

export function parseRichText(src: string): RichBlock[] {
  const blocks: RichBlock[] = [];
  const paragraphs = src.replace(/\r\n?/g, "\n").split(/\n\s*\n/);
  for (const para of paragraphs) {
    const lines = para.split("\n").filter((l) => l.trim() !== "");
    if (lines.length === 0) continue;
    if (lines.every((l) => /^\s*[-*]\s+/.test(l))) {
      blocks.push({
        t: "ul",
        items: lines.map((l) => parseInline(l.replace(/^\s*[-*]\s+/, ""))),
      });
    } else {
      blocks.push({ t: "p", c: parseInline(lines.map((l) => l.trim()).join(" ")) });
    }
  }
  return blocks;
}

export function parseInline(src: string): Inline[] {
  const out: Inline[] = [];
  let text = "";
  const flush = () => {
    if (text) out.push({ t: "text", v: text });
    text = "";
  };
  let i = 0;
  while (i < src.length) {
    const rest = src.slice(i);
    const tok = TOKEN_RE.exec(rest);
    if (tok) {
      flush();
      out.push({ t: "token", kind: tok[1] as TokenKind, id: tok[2]! });
      i += tok[0].length;
      continue;
    }
    const ch = src[i]!;
    if (ch === "`") {
      const end = src.indexOf("`", i + 1);
      if (end > i + 1) {
        flush();
        out.push({ t: "code", v: src.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }
    if (rest.startsWith("**")) {
      const end = src.indexOf("**", i + 2);
      if (end > i + 2) {
        flush();
        out.push({ t: "strong", c: parseInline(src.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    }
    if (ch === "*" || ch === "_") {
      const end = src.indexOf(ch, i + 1);
      // require a non-space right after the opener to avoid "a * b" false positives
      if (end > i + 1 && !/\s/.test(src[i + 1]!)) {
        flush();
        out.push({ t: "em", c: parseInline(src.slice(i + 1, end)) });
        i = end + 1;
        continue;
      }
    }
    text += ch;
    i++;
  }
  flush();
  return out;
}

/** All {{kind:id}} tokens in a rich text string, in order. */
export function extractTokens(src: string): { kind: TokenKind; id: string }[] {
  const out: { kind: TokenKind; id: string }[] = [];
  for (const m of src.matchAll(/\{\{(ref|concept|claim):([A-Za-z0-9.]+)\}\}/g)) {
    out.push({ kind: m[1] as TokenKind, id: m[2]! });
  }
  return out;
}

/** Plain-text rendering (for text alternatives, length checks, evals). */
export function richTextToPlain(src: string): string {
  const inl = (xs: Inline[]): string =>
    xs
      .map((x) => {
        switch (x.t) {
          case "text":
          case "code":
            return x.v;
          case "em":
          case "strong":
            return inl(x.c);
          default:
            return "";
        }
      })
      .join("");
  return parseRichText(src)
    .map((b) => (b.t === "p" ? inl(b.c) : b.items.map((i) => `• ${inl(i)}`).join("\n")))
    .join("\n\n")
    .replace(/[ \t]+/g, " ")
    .trim();
}
