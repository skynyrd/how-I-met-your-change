// Assembly helpers (Epic 07 S9): cosmetic length problems are fitted, not
// failed, and what remains to tell the reader is said once per kind, in words.
import {
  type Block,
  type ChangeStory,
  type DiagramSpec,
  LIMITS,
  richTextToPlain,
  type Violation,
  visibleLength,
} from "@himyc/schema";

export interface Warning {
  code: string;
  message: string;
}

/**
 * Shorten RichText to at most `max` visible characters: whole sentences when
 * that keeps most of it, else whole words (or, inside code, whole name parts)
 * and "…". {{tokens}} are never cut in half; a `code` span or **strong** run
 * cut in half is closed, so a note that is mostly code keeps its code.
 */
export function fitText(text: string, max: number): string {
  if (visibleLength(text) <= max) return text;
  // the longest raw prefix that leaves room for "…"
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (visibleLength(text.slice(0, mid)) <= max - 1) lo = mid;
    else hi = mid - 1;
  }
  const room = text.slice(0, lo);
  const enough = (s: string) => visibleLength(balance(s, false)) >= max * 0.5;
  /** Balanced, and never over `max` (a `**` inside code could make closing add text). */
  const finish = (s: string, ellipsis: boolean) => {
    for (const close of [true, false]) {
      const out = balance(s, ellipsis, close);
      if (visibleLength(out) <= max) return out;
    }
    return `${richTextToPlain(s).slice(0, max - 1)}…`;
  };

  // whole sentences, when they keep at least half of the room
  let sentenceEnd = -1;
  for (const m of room.matchAll(/[.!?]["')\]]?(?=\s+\S)/g)) sentenceEnd = m.index + m[0].length;
  if (sentenceEnd > 0 && enough(room.slice(0, sentenceEnd)))
    return finish(room.slice(0, sentenceEnd).trimEnd(), false);

  // else whole words; else (a long identifier or call chain) before a "." or "("
  const space = room.search(/\s\S*$/);
  const part = Math.max(room.lastIndexOf("."), room.lastIndexOf("("));
  const cut =
    space > 0 && enough(room.slice(0, space))
      ? room.slice(0, space)
      : part > 0 && enough(room.slice(0, part))
        ? room.slice(0, part)
        : room;
  return finish(cut.replace(/[\s,;:—–-]+$/, ""), true);
}

/**
 * Leave nothing half open: drop a {{token cut in half (it can't be closed);
 * close a `code` span or **strong** run cut in half (or, with `close` off,
 * drop it). Closing doesn't add visible characters: the unmatched marker was
 * counted as text.
 */
function balance(s: string, ellipsis: boolean, close = true): string {
  let out = s;
  const open = out.lastIndexOf("{{");
  if (open !== -1 && out.indexOf("}}", open) === -1) out = out.slice(0, open);
  out = out.trimEnd();
  const closers: { at: number; mark: string }[] = [];
  if ((out.match(/`/g)?.length ?? 0) % 2 === 1)
    closers.push({ at: out.lastIndexOf("`"), mark: "`" });
  if ((out.match(/\*\*/g)?.length ?? 0) % 2 === 1)
    closers.push({ at: out.lastIndexOf("**"), mark: "**" });
  // an opener with nothing after it is dropped; the innermost (latest) closes first
  for (const c of closers.sort((a, b) => b.at - a.at)) {
    if (!close || out.slice(c.at + c.mark.length).trim() === "") out = out.slice(0, c.at).trimEnd();
    else out = `${out.replace(/[\s,;:—–-]+$/, "")}${c.mark}`;
  }
  if (!ellipsis) return out;
  return `${out.replace(/[\s,;:—–-]+$/, "")}…`;
}

export type FitKind = "headline" | "thesis" | "bridge" | "note" | "label" | "emphasis";

/**
 * Fit every length-capped field of a story to LIMITS, in place (cosmetic, so
 * it never fails the story). Returns how many fields of each kind changed.
 */
export function fitStory(story: ChangeStory): Partial<Record<FitKind, number>> {
  const counts: Partial<Record<FitKind, number>> = {};
  const fit = (kind: FitKind, text: string, max: number): string => {
    const out = fitText(text, max);
    if (out !== text) counts[kind] = (counts[kind] ?? 0) + 1;
    return out;
  };
  story.headline = fit("headline", story.headline, LIMITS.headline);
  const diagram = (d: DiagramSpec) => {
    for (const n of d.nodes) {
      n.label = fit("label", n.label, LIMITS.diagramLabel);
      if (n.sublabel) n.sublabel = fit("label", n.sublabel, LIMITS.diagramSublabel);
    }
    for (const g of d.groups ?? []) g.label = fit("label", g.label, LIMITS.diagramGroupLabel);
  };
  const blocks = (bs: Block[]) => {
    for (const b of bs) {
      if (b.type === "diagram") diagram(b.diagram);
      else if (b.type === "before-after") {
        diagram(b.value.before);
        diagram(b.value.after);
      }
    }
  };
  if (story.problem) blocks(story.problem.body);
  if (story.solution) {
    blocks(story.solution.body);
    if (story.solution.beforeAfter) {
      diagram(story.solution.beforeAfter.before);
      diagram(story.solution.beforeAfter.after);
    }
  }
  if (story.synthesis) diagram(story.synthesis.flow);
  for (const c of story.concepts) {
    c.thesis = fit("thesis", c.thesis, LIMITS.thesis);
    c.bridge.learned = fit("bridge", c.bridge.learned, LIMITS.bridge);
    if (c.bridge.next) c.bridge.next = fit("bridge", c.bridge.next, LIMITS.bridge);
    for (const a of c.presentation.annotations ?? [])
      a.text = fit("note", a.text, LIMITS.annotation);
    blocks(c.body);
  }
  for (const r of [...(story.storyRefs ?? []), ...story.concepts.flatMap((c) => c.refs)])
    if (r.emphasis && r.emphasis.length > LIMITS.emphasisPerRef) {
      r.emphasis = r.emphasis.slice(0, LIMITS.emphasisPerRef);
      counts.emphasis = (counts.emphasis ?? 0) + 1;
    }
  return counts;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`);

/** What a structural problem means for the reader, once per kind. */
const VIOLATION_WORDS: Record<Exclude<Violation["code"], "LENGTH">, (n: number) => string> = {
  UNKNOWN_ID: (n) =>
    `${plural(n, "A link points", "links point")} at something that isn't in this change.`,
  BAD_REF: (n) =>
    `${plural(n, "A code reference", "code references")} could not be matched to the diff.`,
  COVERAGE: (n) =>
    `${plural(n, "A change is", "changes are")} not placed in the story exactly once; the Diff view shows everything.`,
  CLASSIFICATION: (n) => `${plural(n, "A change is", "changes are")} sorted inconsistently.`,
  ORDER: () => "The steps don't follow every dependency between them.",
  EVIDENCE: (n) =>
    `${plural(n, "A claim's evidence", "claims' evidence")} could not be confirmed in the sources.`,
  TOKEN: (n) => `${plural(n, "A link in the text points", "links in the text point")} at nothing.`,
  DIAGRAM: (n) => `${plural(n, "A diagram is", "diagrams are")} incomplete.`,
};

/**
 * Structural violations as reader-facing warnings: one line per kind with a
 * count, no internal paths. Cosmetic LENGTH violations are left out.
 */
export function describeViolations(violations: Violation[]): Warning[] {
  const counts = new Map<Exclude<Violation["code"], "LENGTH">, number>();
  for (const v of violations)
    if (v.code !== "LENGTH") counts.set(v.code, (counts.get(v.code) ?? 0) + 1);
  return [...counts].map(([code, n]) => ({
    code: `INVALID_${code}`,
    message: VIOLATION_WORDS[code](n),
  }));
}

/** Repeated warnings of one kind become one line with a count. */
export function collapseWarnings(warnings: Warning[]): Warning[] {
  const groups = new Map<string, Warning[]>();
  for (const w of warnings) groups.set(w.code, [...(groups.get(w.code) ?? []), w]);
  return [...groups.entries()].map(([code, ws]) => {
    const messages = [...new Set(ws.map((w) => w.message))];
    if (messages.length === 1) return { code, message: messages[0]! };
    if (code === "CONCEPT_FAILED") {
      const titles = messages.map((m) => /“(.+?)”|"(.+?)"/.exec(m)).map((m) => m?.[1] ?? m?.[2]);
      const named = titles.filter(Boolean).map((t) => `“${t}”`);
      return {
        code,
        message: `${messages.length} steps could not be written in full${named.length === messages.length ? ` (${named.join(", ")})` : ""}; they show their code with a short summary.`,
      };
    }
    return {
      code,
      message: `${messages[0]} (and ${messages.length - 1} more like it)`,
    };
  });
}
