import { richTextToPlain } from "@himyc/schema";

/** RichText without its interactive tokens (refs, claims, concept links). */
export function stripTokens(t: string): string {
  return t.replace(/\{\{(ref|claim|concept):[^}]+\}\}/g, "");
}

/**
 * The first sentence of a note, still as RichText (inline code stays code),
 * for the notes list: tokens dropped (no buttons inside its buttons), the
 * space a dropped token leaves before a word-ending stop closed up, at most
 * about 140 characters.
 */
export function firstSentence(t: string): string {
  const line = stripTokens(t.split("\n")[0]!)
    .replace(/[ \t]+/g, " ")
    .replace(/\s+([.,;:])(?=\s|$)/g, "$1")
    .trim();
  // a stop that ends a sentence outside inline code, then a space or the end
  let inCode = false;
  for (let i = 0; i < line.length; i++) {
    if (i >= 140) {
      // too long: cut, closing an open code span so the rest does not read as code
      const cut = line.slice(0, 139).trimEnd();
      return `${cut}${(cut.match(/`/g)?.length ?? 0) % 2 ? "`" : ""}…`;
    }
    const ch = line[i]!;
    if (ch === "`") inCode = !inCode;
    else if (
      !inCode &&
      i >= 20 &&
      ".!?".includes(ch) &&
      (i + 1 === line.length || line[i + 1] === " ")
    )
      return line.slice(0, i + 1);
  }
  return line;
}

/** The first sentence as plain words (for announcements and tooltips). */
export function plainSentence(t: string): string {
  return richTextToPlain(firstSentence(t)).replace(/\s+/g, " ").trim();
}

/**
 * The shortest path suffix that tells each path apart from the others
 * (`service/OrderService.kt` when two files share a name, else the name).
 */
export function shortestSuffixes(paths: readonly string[]): Map<string, string> {
  const unique = [...new Set(paths)];
  const parts = new Map(unique.map((p) => [p, p.split("/")]));
  const out = new Map<string, string>();
  for (const p of unique) {
    const mine = parts.get(p)!;
    let k = 1;
    for (; k < mine.length; k++) {
      const suffix = mine.slice(-k).join("/");
      const clash = unique.some((q) => q !== p && (q === suffix || q.endsWith(`/${suffix}`)));
      if (!clash) break;
    }
    out.set(p, mine.slice(-k).join("/"));
  }
  return out;
}

/** "1–4, 9, 12–13" */
export function ranges(ns: readonly number[]): string {
  const sorted = [...new Set(ns)].sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j]! + 1) j++;
    out.push(j > i ? `${sorted[i]}–${sorted[j]}` : `${sorted[i]}`);
    i = j + 1;
  }
  return out.join(", ");
}
