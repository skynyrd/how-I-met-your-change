// The story as Markdown (Epic 16): readable on its own and fit for a pull
// request description — prose, each step's notes beside the code they explain
// as fenced diff snippets, diagrams as Mermaid, other changes as a table.
import {
  type Answer,
  type Block,
  type ChangeStory,
  type Claim,
  type CodeRef,
  type Concept,
  changeRevs,
  type DiagramGroup,
  type DiagramSpec,
  type DiffBundle,
  type DiffLine,
  describeSource,
  diagramGroups,
  groupOfNode,
  type Hunk,
  type Inline,
  type InventoryIndex,
  indexInventory,
  modelLabel,
  PR_DESCRIPTION_LIMIT,
  parseRichText,
  type ResolvedRef,
  resolveRef,
  sequenceParticipants,
  storyModelNames,
  storyModelsText,
} from "@himyc/schema";

export { PR_DESCRIPTION_LIMIT };

export interface MarkdownOptions {
  /** Saved questions and answers to append (Epic 12). */
  answers?: Answer[];
  /** Most lines of one diff snippet before it is shortened (default 40). */
  maxSnippetLines?: number;
  /** Most diff snippets under one step; the code its notes explain always shows (default: all). */
  maxSnippetsPerStep?: number;
  /**
   * Longest the Markdown may be (default {@link PR_DESCRIPTION_LIMIT}). Above
   * it the story is told with less code, level by level (see {@link MarkdownLevel});
   * `Infinity` keeps every snippet.
   */
  maxLength?: number;
}

/**
 * How much code the Markdown shows, from all of it to none:
 * - `whole`: every change of every step (long snippets shortened to 40 lines);
 * - `snippets`: shorter snippets, and only as many per step as fit — the code
 *   the notes explain always shows, the rest is listed by file;
 * - `noted-lines`: only the lines the notes point at (±2), the rest listed;
 * - `note-list`: the notes as `path:line — note` bullets, no code;
 * - `capped-notes`: the first notes of each step, then "…and N more notes".
 */
export type MarkdownLevel = "whole" | "snippets" | "noted-lines" | "note-list" | "capped-notes";

export interface MarkdownInfo {
  markdown: string;
  /** Characters (UTF-16 code units, as GitHub and JavaScript count them). */
  length: number;
  /** The length it had to fit (default: GitHub's PR description limit). */
  limit: number;
  fits: boolean;
  level: MarkdownLevel;
}

/** Most lines of one snippet: in full, then shorter and shorter until the story fits. */
const SNIPPET_LINES = [40, 24, 16, 10];
/** Lines kept around a noted line at the `noted-lines` level. */
const NOTED_RADIUS = 2;

type Level =
  | { kind: "snippets"; lines: number; snippets: number }
  | { kind: "noted-lines" }
  | { kind: "note-list" }
  | { kind: "capped-notes"; notes: number };

const WHOLE: Level = {
  kind: "snippets",
  lines: SNIPPET_LINES[0]!,
  snippets: Number.POSITIVE_INFINITY,
};

const PERSPECTIVE: Record<string, string> = {
  "end-user": "What people using it experienced",
  developer: "What developers ran into",
  operator: "What operators ran into",
  system: "What the system did",
  unknown: "What the change addresses",
};

const EVIDENCE: Record<string, string> = {
  "well-documented": "stated in the PR and linked issue",
  "partially-documented": "partly stated, partly inferred",
  undocumented: "not stated; inferred from the code",
};

const ASIDE: Record<string, string> = { note: "Note", caveat: "Caveat", evidence: "Evidence" };

export function fmtDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric" });
}

/** A fence longer than any backtick run inside the code. */
function fence(text: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  return "`".repeat(longest + 1);
}

function inlineCode(v: string): string {
  if (!v.includes("`")) return `\`${v}\``;
  return `\`\` ${v} \`\``;
}

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();
const plural = (n: number, word: string) =>
  `${n.toLocaleString("en")} ${word}${n === 1 ? "" : "s"}`;
const hunkOf = (lineId: string) => lineId.split(".").slice(0, 2).join(".");

/**
 * Which models wrote the story, by readable name: the writing models first,
 * then the ones that sorted the changes (["Opus 5.5", "Haiku 4.5"]).
 */
export function storyModels(story: ChangeStory): string[] {
  const { writing, sorting } = storyModelNames(story.provenance.stages);
  return [...new Set([...writing, ...sorting])];
}

/**
 * Headings inside a saved answer sit under the question, not beside the
 * story's own sections: `# x` becomes `#### x`. Code fences are left alone.
 */
function demoteHeadings(md: string): string {
  let fenceMark: string | null = null;
  return md
    .split("\n")
    .map((line) => {
      const f = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
      if (f && (!fenceMark || f.startsWith(fenceMark))) {
        fenceMark = fenceMark ? null : f;
        return line;
      }
      if (fenceMark) return line;
      return line.replace(
        /^(\s{0,3})(#{1,6})(?=\s|$)/,
        (_, sp: string, h: string) => `${sp}${"#".repeat(Math.min(6, h.length + 3))}`,
      );
    })
    .join("\n");
}

/** A step's code: its changes, the notes on them, and the unchanged code it cites. */
interface StepCode {
  hunkIds: string[];
  notes: { at: string; text: string }[];
  /** Hunks a note points into: their code always shows (until no code shows at all). */
  noted: Set<string>;
  contextRefs: string[];
  /** Lines worth keeping when a snippet is shortened. */
  interesting: Set<string>;
}

/** What every rendering of one story shares: indexes, numbering, claims, steps' code. */
class Prepared {
  readonly idx: InventoryIndex;
  readonly refs = new Map<string, CodeRef>();
  readonly numeral = new Map<string, string>();
  readonly concepts = new Map<string, Concept>();
  readonly claims = new Map<string, Claim>();
  readonly context = new Map<string, Map<number, string>>();
  readonly code = new Map<string, StepCode>();
  /** Most hunks without a note, and most notes, one step has (bounds of the searches below). */
  readonly maxUnnoted: number;
  readonly maxNotes: number;

  constructor(
    readonly story: ChangeStory,
    readonly bundle: DiffBundle,
  ) {
    this.idx = indexInventory(bundle.inventory, bundle.contextFiles);
    for (const r of story.storyRefs ?? []) this.refs.set(r.id, r);
    for (const c of story.concepts) {
      this.concepts.set(c.id, c);
      for (const r of c.refs) this.refs.set(r.id, r);
    }
    for (const c of [
      ...(story.problem?.claims ?? []),
      ...(story.solution?.claims ?? []),
      ...story.concepts.flatMap((x) => x.claims),
    ])
      this.claims.set(c.id, c);
    for (const w of bundle.contextWindows) {
      const m = this.context.get(w.fileId) ?? new Map<number, string>();
      for (const [i, l] of w.lines.entries()) m.set(w.start + i, l);
      this.context.set(w.fileId, m);
    }
    // the reader's numbering: problem, solution, steps, big picture
    let n = 0;
    const next = () => String(++n).padStart(2, "0");
    if (story.problem) this.numeral.set("problem", next());
    if (story.solution) this.numeral.set("solution", next());
    for (const id of story.teachingOrder) if (this.concepts.has(id)) this.numeral.set(id, next());
    if (story.synthesis) this.numeral.set("fits", next());
    for (const c of story.concepts) this.code.set(c.id, this.stepCode(c));
    const steps = [...this.code.values()];
    this.maxUnnoted = Math.max(
      0,
      ...steps.map((s) => s.hunkIds.filter((h) => !s.noted.has(h)).length),
    );
    this.maxNotes = Math.max(0, ...steps.map((s) => s.notes.length));
  }

  resolve(refId: string): ResolvedRef | null {
    const ref = this.refs.get(refId);
    const r = ref ? resolveRef(ref, this.idx) : null;
    return r?.ok ? r.value : null;
  }

  /** The hunks of a step's units, refs and notes, in that order. */
  private stepCode(c: Concept): StepCode {
    const hunkIds: string[] = [];
    const add = (id: string | undefined) => id && !hunkIds.includes(id) && hunkIds.push(id);
    const notes = (c.presentation.annotations ?? []).filter((a) => this.idx.lineById.has(a.at));
    for (const a of notes) add(hunkOf(a.at));
    for (const u of c.unitIds) for (const h of this.idx.unitById.get(u)?.hunkIds ?? []) add(h);
    const contextRefs: string[] = [];
    const interesting = new Set<string>(notes.map((a) => a.at));
    for (const r of c.refs) {
      const res = this.resolve(r.id);
      if (!res) continue;
      if (res.isContext) contextRefs.push(r.id);
      else add(res.lines[0] ? hunkOf(res.lines[0].id) : undefined);
      for (const l of res.emphasisLineIds) interesting.add(l);
    }
    for (const u of c.unitIds)
      for (const l of this.idx.unitById.get(u)?.lineIds ?? []) interesting.add(l);
    return {
      hunkIds,
      notes,
      noted: new Set(notes.map((a) => hunkOf(a.at))),
      contextRefs,
      interesting,
    };
  }
}

class Writer {
  readonly claimsUsed: string[] = [];
  readonly out: string[] = [];
  /** Changes or notes some step left out to keep the Markdown short. */
  trimmed = 0;

  constructor(
    readonly p: Prepared,
    readonly level: Level,
    /** null: say it fits (when it was shortened); a number: say how long it is. */
    readonly long: number | null,
  ) {}

  get story() {
    return this.p.story;
  }
  get idx() {
    return this.p.idx;
  }
  /** Lines of one snippet. */
  get maxLines() {
    return this.level.kind === "snippets" ? this.level.lines : SNIPPET_LINES.at(-1)!;
  }
  /** Code fences for steps' changes and cited code (not at the note-list levels). */
  get showsCode() {
    return this.level.kind === "snippets" || this.level.kind === "noted-lines";
  }

  push(...lines: string[]) {
    this.out.push(...lines, "");
  }

  resolve(refId: string): ResolvedRef | null {
    return this.p.resolve(refId);
  }

  refLabel(refId: string): string {
    const r = this.resolve(refId);
    if (!r) return refId;
    const base = r.path.split("/").pop() ?? r.path;
    const lines = r.startLine === r.endLine ? `${r.startLine}` : `${r.startLine}–${r.endLine}`;
    return `${base}:${lines}${r.side === "old" && !r.isContext ? " (before)" : ""}`;
  }

  // ── rich text ───────────────────────────────────────────────────

  inline(xs: Inline[]): string {
    let out = "";
    /** a footnote mark (or a dropped claim) was just placed */
    let mark = false;
    for (const x of xs) {
      if (x.t === "token" && x.kind === "claim") {
        // "twice {{claim:P1}}." → "twice[^P1]."; claims become footnotes with their evidence
        out = out.replace(/ +$/, "");
        if (this.p.claims.has(x.id)) {
          if (!this.claimsUsed.includes(x.id)) this.claimsUsed.push(x.id);
          out += `[^${x.id}]`;
        }
        mark = true;
        continue;
      }
      let s = "";
      switch (x.t) {
        case "text":
          s = x.v.replace(/</g, "&lt;");
          // no space between a mark and the punctuation after it; code spans stay as written
          if (mark) s = s.replace(/^ +(?=[.,;:!?)]|$)/, "");
          break;
        case "code":
          s = inlineCode(x.v);
          break;
        case "em":
          s = `*${this.inline(x.c)}*`;
          break;
        case "strong":
          s = `**${this.inline(x.c)}**`;
          break;
        case "token":
          if (x.kind === "ref") s = inlineCode(this.refLabel(x.id));
          else if (x.kind === "concept") {
            const c = this.p.concepts.get(x.id);
            const n = this.p.numeral.get(x.id);
            s = c ? `*${c.title}*${n ? ` (step ${n})` : ""}` : x.id;
          }
          break;
      }
      mark = false;
      out += s;
    }
    return out;
  }

  rich(text: string): string {
    return parseRichText(text)
      .map((b) =>
        b.t === "p"
          ? this.inline(b.c).trim()
          : b.items.map((i) => `- ${this.inline(i)}`).join("\n"),
      )
      .join("\n\n");
  }

  // ── code ────────────────────────────────────────────────────────

  diffLine(l: DiffLine): string {
    return `${l.kind === "add" ? "+" : l.kind === "del" ? "-" : " "}${l.text}`;
  }

  /** Lines worth showing: near the interesting ones, shortened to the budget. */
  pick(lines: DiffLine[], interesting: Set<string>): (DiffLine | number)[] {
    if (lines.length <= this.maxLines) return lines;
    const keep = new Set<number>();
    const around = (match: (l: DiffLine) => boolean) =>
      lines.forEach((l, i) => {
        if (match(l))
          for (let k = Math.max(0, i - 3); k <= Math.min(lines.length - 1, i + 3); k++) keep.add(k);
      });
    around((l) => interesting.has(l.id));
    // nothing marked in this hunk: show what it changes
    if (!keep.size) around((l) => l.kind !== "context");
    return this.keepOnly(lines, keep, this.maxLines);
  }

  /** Only the lines around the noted ones (the `noted-lines` level). */
  pickNoted(lines: DiffLine[], noted: Set<string>): (DiffLine | number)[] {
    const keep = new Set<number>();
    lines.forEach((l, i) => {
      if (noted.has(l.id))
        for (
          let k = Math.max(0, i - NOTED_RADIUS);
          k <= Math.min(lines.length - 1, i + NOTED_RADIUS);
          k++
        )
          keep.add(k);
    });
    return this.keepOnly(lines, keep, Number.POSITIVE_INFINITY);
  }

  /** The kept lines, with the count of each run of lines left out between them. */
  keepOnly(lines: DiffLine[], keep: Set<number>, most: number): (DiffLine | number)[] {
    const out: (DiffLine | number)[] = [];
    let shown = 0;
    let skipped = 0;
    lines.forEach((l, i) => {
      if (keep.has(i) && shown < most) {
        if (skipped) out.push(skipped);
        skipped = 0;
        out.push(l);
        shown++;
      } else skipped++;
    });
    if (skipped) out.push(skipped);
    return out;
  }

  snippet(path: string, header: string, lines: (DiffLine | number)[], lang = "diff") {
    const body = lines
      .map((l) =>
        typeof l === "number"
          ? `@@ … ${l} line${l === 1 ? "" : "s"} not shown … @@`
          : lang === "diff"
            ? this.diffLine(l)
            : l.text,
      )
      .join("\n");
    const f = fence(body);
    this.push(`${inlineCode(path)}${header ? ` · ${header}` : ""}`, `${f}${lang}`, body, f);
  }

  hunkSnippet(h: Hunk, lines: (DiffLine | number)[]) {
    const file = this.idx.fileById.get(h.fileId);
    const section = h.header.replace(/^@@[^@]*@@\s?/, "").trim();
    const range = `lines ${h.newStart}–${h.newStart + Math.max(0, h.newLines - 1)}`;
    this.snippet(
      file?.path ?? h.fileId,
      section ? `${range} · ${inlineCode(section)}` : range,
      lines,
    );
  }

  refSnippet(refId: string) {
    if (!this.showsCode) return;
    const r = this.resolve(refId);
    if (!r) return;
    if (r.isContext) {
      const m = this.p.context.get(r.ref.fileId);
      const lines: DiffLine[] = [];
      for (let n = r.startLine; n <= r.endLine; n++)
        lines.push({ id: `${r.ref.fileId}:${n}`, kind: "context", text: m?.get(n) ?? "" });
      const ext = /\.([A-Za-z0-9]+)$/.exec(r.path)?.[1]?.toLowerCase() ?? "";
      this.snippet(
        r.path,
        `unchanged · lines ${r.startLine}–${r.endLine}`,
        this.pick(lines, new Set()),
        ext,
      );
      return;
    }
    this.snippet(
      r.path,
      `${r.side === "old" ? "before · " : ""}lines ${r.startLine}–${r.endLine}`,
      this.pick(r.lines, new Set(r.emphasisLineIds)),
    );
  }

  // ── diagrams ────────────────────────────────────────────────────

  mermaid(d: DiagramSpec, title?: string) {
    const lines = d.kind === "sequence" ? sequenceMermaid(d) : flowMermaid(d);
    const head = title ?? d.title;
    this.push(...(head ? [`*${head}*`, ""] : []), "```mermaid", ...lines, "```");
    if (d.caption) this.push(this.rich(d.caption));
  }

  blocks(blocks: Block[], codeForRefs: boolean) {
    for (const b of blocks) {
      if (b.type === "prose") this.push(this.rich(b.text));
      else if (b.type === "aside")
        this.push(
          this.rich(`**${ASIDE[b.tone] ?? "Note"}:** ${b.text}`)
            .split("\n")
            .map((l) => `> ${l}`)
            .join("\n"),
        );
      else if (b.type === "diagram") this.mermaid(b.diagram);
      else if (b.type === "before-after") {
        this.mermaid(b.value.before, "Before");
        this.mermaid(b.value.after, "After");
      } else if (b.type === "excerpt" && codeForRefs && this.showsCode) {
        for (const r of b.refs) this.refSnippet(r);
        if (b.caption) this.push(`*${this.rich(b.caption)}*`);
      }
    }
  }

  /** Refs a chapter's prose cites, in order (for the problem and the solution). */
  citedRefs(blocks: Block[]): string[] {
    const ids: string[] = [];
    for (const b of blocks)
      if (b.type === "prose" || b.type === "aside")
        for (const m of b.text.matchAll(/\{\{ref:(R\d+)\}\}/g))
          if (!ids.includes(m[1]!)) ids.push(m[1]!);
    return ids;
  }

  // ── chapters ────────────────────────────────────────────────────

  header() {
    const s = this.story;
    const kind =
      s.source.kind === "github-pr"
        ? "pull request"
        : s.source.kind.includes("commit")
          ? "commit"
          : "range";
    const date = s.meta.mergedAt ?? s.meta.createdAt;
    const st = this.p.bundle.inventory.stats;
    // `himyc ~/bovi` tells HEAD: name the commit it was
    const src =
      s.source.kind === "local-commit"
        ? `${describeSource(s.source, { short: true }).replace(/@[^@]*$/, "")}@${changeRevs(s.source, s.meta).head}`
        : describeSource(s.source, { short: true });
    const parts = [
      `**${src}**`,
      kind,
      ...(date ? [fmtDate(date)] : []),
      ...(s.meta.authors.length ? [s.meta.authors.map((a) => a.name).join(", ")] : []),
      `${plural(st.files, "file")}, +${st.additions.toLocaleString("en")} −${st.deletions.toLocaleString("en")}`,
    ];
    this.push(`# ${this.rich(s.headline).replace(/\n+/g, " ")}`);
    this.push(parts.join(" · "));
    if (s.meta.title && s.meta.title !== s.headline)
      this.push(`> ${s.meta.title.replace(/</g, "&lt;")}`);
    if (s.status !== "complete")
      this.push(
        `> **${s.status === "partial" ? "Parts of this story could not be written." : `Story status: ${s.status}.`}**`,
      );
  }

  /** The seven answers, up front: a pull request's reader may stop here. */
  inShort() {
    const s = this.story.synthesis;
    if (!s) return;
    const a = s.answers;
    const pieces = a.keyPieces
      .map((k) => {
        const n = this.p.numeral.get(k.conceptId);
        return `   - ${this.rich(k.oneLiner)}${n ? ` (step ${n})` : ""}`;
      })
      .join("\n");
    const qa: [string, string][] = [
      ["What problem was solved?", this.rich(a.problem)],
      ["Who or what experienced it?", this.rich(a.affected)],
      ["What did the developers choose?", this.rich(a.solution)],
      ["Why does it work?", this.rich(a.whyItWorks)],
      ["What are the important pieces?", `\n${pieces}`],
      ["How do they connect?", this.rich(a.connections)],
      ["What else changed?", this.rich(a.otherChanges)],
    ];
    // an answer the story left empty (no key pieces) gets no line
    const rows = qa.filter(([, ans]) => ans.trim());
    if (!rows.length) return;
    this.push("**In short**");
    this.push(
      rows
        .map(([q, ans], i) => `${i + 1}. **${q}** ${ans.replace(/\n\n+/g, "\n   ").trimEnd()}`)
        .join("\n"),
    );
  }

  problem() {
    const p = this.story.problem;
    if (!p) return;
    this.push(`## ${this.p.numeral.get("problem")} · The problem`);
    this.push(`**${this.rich(p.headline)}**`);
    this.push(`*${PERSPECTIVE[p.perspective] ?? ""} — ${EVIDENCE[p.evidenceSummary] ?? ""}.*`);
    this.push(this.rich(p.affected));
    this.blocks(p.body, true);
    for (const r of this.citedRefs(p.body)) this.refSnippet(r);
  }

  solution() {
    const s = this.story.solution;
    if (!s) return;
    this.push(`## ${this.p.numeral.get("solution")} · The solution`);
    this.push(`**${this.rich(s.headline)}**`);
    this.blocks(s.body, true);
    if (s.beforeAfter) {
      this.mermaid(s.beforeAfter.before, "Before");
      this.mermaid(s.beforeAfter.after, "After");
    }
    for (const r of this.citedRefs(s.body)) this.refSnippet(r);
    this.push(`**Why it works.** ${this.rich(s.whyItWorks)}`);
  }

  concept(c: Concept) {
    this.push(`## ${this.p.numeral.get(c.id)} · ${c.title}`);
    if (c.kicker) this.push(`*${c.kicker}*`);
    this.push(`**${this.rich(c.thesis)}**`);
    this.blocks(c.body, false);
    if (c.why) this.push(`**Why this way.** ${this.rich(c.why)}`);

    const { hunkIds, notes, noted, contextRefs, interesting } = this.p.code.get(c.id)!;
    if (!hunkIds.length && !contextRefs.length) return this.bridge(c);

    const files = new Set(hunkIds.map((id) => this.idx.hunkById.get(id)?.fileId ?? id));
    const what = [
      ...(hunkIds.length
        ? [`${plural(hunkIds.length, "change")} in ${plural(files.size, "file")}`]
        : []),
      ...(contextRefs.length ? [plural(contextRefs.length, "excerpt")] : []),
    ].join(", and ");
    // folded: a pull request's reader opens the code they want
    this.push("<details>", `<summary>The code: ${what}</summary>`);

    if (this.level.kind === "snippets" || this.level.kind === "noted-lines") {
      const level = this.level;
      // the code the notes explain always shows; the rest as room allows
      let room = level.kind === "snippets" ? level.snippets : 0;
      const shown = hunkIds.filter((id) => noted.has(id) || room-- > 0);
      let n = 0;
      for (const id of shown) {
        const h = this.idx.hunkById.get(id);
        if (!h) continue;
        const here = notes.filter((a) => hunkOf(a.at) === h.id);
        this.hunkSnippet(
          h,
          level.kind === "snippets"
            ? this.pick(h.lines, interesting)
            : this.pickNoted(h.lines, new Set(here.map((a) => a.at))),
        );
        if (here.length)
          this.push(
            here
              .map((a) => `${++n}. **${this.noteLine(a.at, false)}** — ${this.noteText(a.text)}`)
              .join("\n"),
          );
      }
      this.notShown(
        hunkIds.filter((id) => !shown.includes(id)),
        "Also in this step, not shown here",
      );
      for (const r of contextRefs) this.refSnippet(r);
    } else {
      // no code: each note says where it points
      const most = this.level.kind === "capped-notes" ? this.level.notes : Number.POSITIVE_INFINITY;
      const listed = notes.slice(0, most);
      if (listed.length)
        this.push(
          listed
            .map((a) => `- ${inlineCode(this.noteLine(a.at, true))} — ${this.noteText(a.text)}`)
            .join("\n"),
        );
      const more = notes.length - listed.length;
      if (more) {
        this.trimmed += more;
        this.push(`*…and ${plural(more, "more note")} — the offline page (.html) has them all.*`);
      }
      this.notShown(hunkIds, "The code isn't shown here");
    }
    this.push("</details>");
    this.bridge(c);
  }

  /** "line 14", or with the path: "src/a.ts:14"; "(before)" for removed lines. */
  noteLine(lineId: string, withPath: boolean): string {
    const l = this.idx.lineById.get(lineId)!;
    const no = l.kind === "del" ? l.oldNo : (l.newNo ?? l.oldNo);
    const before = l.kind === "del" ? " (before)" : "";
    if (!withPath) return `line ${no}${before}`;
    const h = this.idx.hunkById.get(hunkOf(lineId));
    const path = (h && this.idx.fileById.get(h.fileId)?.path) ?? hunkOf(lineId);
    return `${path}:${no}${before}`;
  }

  noteText(text: string): string {
    return this.rich(text).replace(/\n+/g, " ");
  }

  /** A step's changes that aren't shown, by file. */
  notShown(hunkIds: string[], lead: string) {
    const hunks = hunkIds.flatMap((id) => this.idx.hunkById.get(id) ?? []);
    if (!hunks.length) return;
    this.trimmed += hunks.length;
    const files = new Map<string, { add: number; del: number }>();
    for (const h of hunks) {
      const path = this.idx.fileById.get(h.fileId)?.path ?? h.fileId;
      const f = files.get(path) ?? { add: 0, del: 0 };
      for (const l of h.lines) {
        if (l.kind === "add") f.add++;
        else if (l.kind === "del") f.del++;
      }
      files.set(path, f);
    }
    const list = [...files].slice(0, 6).map(([p, f]) => `${inlineCode(p)} +${f.add} −${f.del}`);
    const more = files.size > 6 ? `, and ${files.size - 6} more` : "";
    this.push(
      `*${lead}: ${plural(hunks.length, lead.startsWith("Also") ? "more change" : "change")} in ${plural(files.size, "file")} — ${list.join(", ")}${more}.*`,
    );
  }

  bridge(c: Concept) {
    if (c.bridge.learned) this.push(`> *You now know:* ${this.rich(c.bridge.learned)}`);
  }

  synthesis() {
    const s = this.story.synthesis;
    if (!s) return;
    this.push(`## ${this.p.numeral.get("fits")} · The big picture`);
    this.push(this.rich(s.summary));
    this.mermaid(s.flow);
  }

  otherChanges() {
    const groups = this.story.otherChanges;
    this.push("## Other changes");
    if (!groups.length) return this.push("Everything in this change is part of the story.");
    this.push("Not part of the main story, each with the reason it was set aside.");
    const rows = groups.map((g) => {
      const files = [
        ...new Set(
          g.unitIds
            .map((u) => this.idx.unitById.get(u)?.fileId)
            .map((f) => (f ? this.idx.fileById.get(f)?.path : undefined))
            .filter((p): p is string => !!p),
        ),
      ];
      const shown = files.slice(0, 4).map(inlineCode).join(", ");
      const more = files.length > 4 ? ` and ${files.length - 4} more` : "";
      return `| ${cell(g.label)} | ${cell(g.reason)} | ${shown}${more} | +${g.stats.additions} −${g.stats.deletions} |`;
    });
    this.push(
      "| Change | Why it isn't in the story | Files | Lines |",
      "|---|---|---|---|",
      ...rows,
    );
  }

  questions(answers: Answer[]) {
    const done = answers.filter((a) => a.status === "done");
    if (!done.length) return;
    const stepName = (id?: string) => {
      if (!id) return "the story";
      if (id === "problem") return "the problem";
      if (id === "solution") return "the solution";
      if (id === "fits") return "the big picture";
      if (id === "other") return "the other changes";
      const c = this.p.concepts.get(id.replace(/^c-/, ""));
      return c ? `*${c.title}*` : id;
    };
    this.push("## Questions asked about this story");
    for (const a of done) {
      this.push(
        `**${a.question.replace(/\s+/g, " ").trim().replace(/</g, "&lt;")}**  `,
        `<sub>About ${stepName(a.stepId)}${a.note ? `, note ${a.note.n}` : ""} · answered by ${modelLabel(a.servedModel ?? a.model)}${a.effort ? ` (${a.effort} effort)` : ""} · ${fmtDate(a.createdAt)}</sub>`,
      );
      this.push(demoteHeadings(a.answer.trim()));
    }
  }

  /** Footnotes for the claims the text marked: the claim and its evidence. */
  footnotes() {
    const LEVEL: Record<string, string> = {
      observed: "Observed",
      inferred: "Inferred",
      uncertain: "Uncertain",
    };
    const KIND: Record<string, string> = {
      "pr-description": "PR description",
      "commit-message": "commit message",
      "review-comment": "review comment",
    };
    const defs = this.claimsUsed.map((id) => {
      const c = this.p.claims.get(id)!;
      const ev = c.evidence;
      const sources = ev.sources.map((s) =>
        "codeRef" in s
          ? `${s.kind} ${inlineCode(this.refLabel(s.codeRef))}${s.quote ? `: “${s.quote}”` : ""}`
          : `${KIND[s.kind] ?? s.kind}${/^(pr|commit)$/i.test(s.ref) ? "" : ` ${s.ref}`}: “${s.quote}”`,
      );
      const why = [sources.join("; "), ev.reasoning ?? ""].filter(Boolean).join(". ");
      // claim text may itself carry tokens; never nest footnotes
      const text = this.rich(c.text.replace(/\{\{claim:[^}]+\}\}/g, "")).replace(/\n+/g, " ");
      return `[^${id}]: ${text} *${LEVEL[ev.level] ?? ev.level}*${why ? ` — ${why.replace(/\s+/g, " ")}` : ""}`;
    });
    if (defs.length) this.push(defs.join("\n"));
  }

  /** What the shortened Markdown leaves out, said truthfully. */
  shortened(): string {
    switch (this.level.kind) {
      case "snippets":
        return this.trimmed
          ? "Some steps list changes instead of showing them"
          : this.level.lines < SNIPPET_LINES[0]!
            ? "Long snippets are shortened"
            : "";
      case "noted-lines":
        return "Steps show only the lines their notes point at";
      case "note-list":
        return "Steps list their notes without the code";
      case "capped-notes":
        return this.trimmed
          ? "Steps list only their first notes, without the code"
          : "Steps list their notes without the code";
    }
  }

  colophon() {
    const p = this.story.provenance;
    const models = storyModelsText(p.stages);
    const cli = p.stages.some((s) => s.runner === "claude-code-cli");
    const by = models
      ? `written by ${models}${cli ? ", through Claude Code" : ""}`
      : "written by hand";
    this.push("---");
    const cut = this.shortened();
    // The "fits" sentence is only ever used when the result fits (see storyToMarkdown),
    // and it is shorter than the "too long" one, so swapping them can't change the verdict.
    if (this.long !== null)
      this.push(
        `<sub>${cut ? `${cut}, but this Markdown is still` : "This Markdown is"} ${this.long.toLocaleString("en")} characters, longer than a GitHub pull request description allows (${PR_DESCRIPTION_LIMIT.toLocaleString("en")}); the offline page (.html) has the whole story.</sub>`,
      );
    else if (cut)
      this.push(
        `<sub>${cut}, so this fits a pull request description; the offline page (.html) has the whole story.</sub>`,
      );
    this.push(
      `<sub>Generated with How I Met Your Change · ${by} · ${fmtDate(p.generatedAt)} · pipeline ${p.pipelineVersion}</sub>`,
    );
  }
}

function render(p: Prepared, answers: Answer[], level: Level, long: number | null): string {
  const w = new Writer(p, level, long);
  w.header();
  w.inShort();
  w.problem();
  w.solution();
  for (const id of p.story.teachingOrder) {
    const c = p.concepts.get(id);
    if (c) w.concept(c);
  }
  w.synthesis();
  w.otherChanges();
  w.questions(answers);
  w.colophon();
  w.footnotes();
  return `${w.out
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()}\n`;
}

function levelName(level: Level): MarkdownLevel {
  if (level.kind !== "snippets") return level.kind;
  return level.lines >= SNIPPET_LINES[0]! && level.snippets === Number.POSITIVE_INFINITY
    ? "whole"
    : "snippets";
}

/**
 * The story as Markdown, and how it fits: the most code that keeps it under
 * `maxLength` (default: GitHub's 65,536-character PR description), with a
 * colophon that says truthfully whether it fits a pull request description.
 */
export function markdownInfo(
  story: ChangeStory,
  bundle: DiffBundle,
  opts: MarkdownOptions = {},
): MarkdownInfo {
  const p = new Prepared(story, bundle);
  const answers = opts.answers ?? [];
  const limit = opts.maxLength ?? PR_DESCRIPTION_LIMIT;

  /** The Markdown at this level, its colophon true to its length. */
  const final = (level: Level, md = render(p, answers, level, null)): string => {
    if (md.length <= PR_DESCRIPTION_LIMIT) return md;
    // too long for GitHub: say so, with the length the saying makes
    let n = md.length;
    let out = md;
    for (let i = 0; i < 4; i++) {
      out = render(p, answers, level, n);
      if (out.length === n) break;
      n = out.length;
    }
    return out;
  };
  const info = (level: Level, md: string): MarkdownInfo => ({
    markdown: md,
    length: md.length,
    limit,
    fits: md.length <= limit,
    level: levelName(level),
  });
  /** The Markdown at this level when it fits the limit, else null. */
  const attempt = (level: Level): string | null => {
    const md = render(p, answers, level, null);
    if (md.length <= PR_DESCRIPTION_LIMIT) return md.length <= limit ? md : null;
    if (limit <= PR_DESCRIPTION_LIMIT) return null;
    const out = final(level, md);
    return out.length <= limit ? out : null;
  };

  if (opts.maxSnippetLines !== undefined || opts.maxSnippetsPerStep !== undefined) {
    const level: Level = {
      kind: "snippets",
      lines: opts.maxSnippetLines ?? SNIPPET_LINES[0]!,
      snippets: opts.maxSnippetsPerStep ?? Number.POSITIVE_INFINITY,
    };
    return info(level, final(level));
  }

  const whole = attempt(WHOLE);
  if (whole) return info(WHOLE, whole);
  // as many snippets per step as fit (the notes' code always shows), shorter ones if need be
  for (const lines of SNIPPET_LINES) {
    const best = search(p.maxUnnoted, (snippets) => attempt({ kind: "snippets", lines, snippets }));
    if (best) return info({ kind: "snippets", lines, snippets: best.n }, best.md);
  }
  for (const level of [{ kind: "noted-lines" }, { kind: "note-list" }] as Level[]) {
    const md = attempt(level);
    if (md) return info(level, md);
  }
  const capped = search(Math.max(0, p.maxNotes - 1), (notes) =>
    attempt({ kind: "capped-notes", notes }),
  );
  if (capped) return info({ kind: "capped-notes", notes: capped.n }, capped.md);
  // even the shortest telling is too long: say how long it is
  const last: Level = { kind: "capped-notes", notes: 0 };
  return info(last, final(last));
}

/** The largest n in [0, hi] whose Markdown fits (longer as n grows), or null. */
function search(hi: number, at: (n: number) => string | null): { n: number; md: string } | null {
  let lo = 0;
  let best: { n: number; md: string } | null = null;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const md = at(mid);
    if (md) {
      best = { n: mid, md };
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return best;
}

/** The whole story as Markdown, short enough for a pull request description. */
export function storyToMarkdown(
  story: ChangeStory,
  bundle: DiffBundle,
  opts: MarkdownOptions = {},
): string {
  return markdownInfo(story, bundle, opts).markdown;
}

// ── Mermaid ─────────────────────────────────────────────────────────

const MARK: Record<string, string> = { added: " (new)", removed: " (removed)", failing: " ✕" };

/** A flowchart; each application is a subgraph around its nodes. */
function flowMermaid(d: DiagramSpec): string[] {
  const id = new Map(d.nodes.map((n, i) => [n.id, `n${i}`]));
  const q = (s: string) => s.replace(/"/g, "#quot;").replace(/[<>]/g, " ");
  const node = (n: DiagramSpec["nodes"][number]) =>
    `${id.get(n.id)}["${q(n.label)}${n.sublabel ? `<br/><small>${q(n.sublabel)}</small>` : ""}${MARK[n.status ?? ""] ?? ""}"]`;
  const lines = [d.kind === "state" || d.nodes.length <= 3 ? "flowchart LR" : "flowchart TD"];
  const groups = diagramGroups(d);
  const owned = groupOfNode(d);
  groups.forEach((g, i) => {
    lines.push(`  subgraph g${i}["${q(g.label)}"]`);
    for (const n of d.nodes) if (owned.get(n.id)?.id === g.id) lines.push(`    ${node(n)}`);
    lines.push("  end");
  });
  for (const n of d.nodes) if (!owned.has(n.id)) lines.push(`  ${node(n)}`);
  for (const e of d.edges) {
    const a = id.get(e.from);
    const b = id.get(e.to);
    if (!a || !b) continue;
    const arrow = e.style === "async" || e.status === "removed" ? "-.->" : "-->";
    const label = [e.label, MARK[e.status ?? ""]?.trim()].filter(Boolean).join(" ");
    lines.push(`  ${a} ${arrow}${label ? `|"${q(label)}"|` : ""} ${b}`);
  }
  return lines;
}

/**
 * A sequence diagram, numbered like the reader's: each application is a box
 * around its participants; a call is a solid arrow, a reply with data a
 * dashed one, an event an open arrow.
 */
function sequenceMermaid(d: DiagramSpec): string[] {
  const id = new Map(d.nodes.map((n, i) => [n.id, `n${i}`]));
  // `;` and `#` end a statement or start an entity; `<`, `>` read as markup
  const t = (s: string) => s.replace(/[;#<>\n]/g, " ").trim();
  const lines = ["sequenceDiagram", "  autonumber"];
  const owned = groupOfNode(d);
  let box: DiagramGroup | undefined;
  for (const n of sequenceParticipants(d)) {
    const g = owned.get(n.id);
    if (g !== box) {
      if (box) lines.push("  end");
      // "transparent" first, so a name that starts with a color stays a name
      if (g) lines.push(`  box transparent ${t(g.label)}`);
      box = g;
    }
    lines.push(
      `${box ? "    " : "  "}${n.role === "actor" ? "actor" : "participant"} ${id.get(n.id)} as ${t(n.label)}${MARK[n.status ?? ""] ?? ""}`,
    );
  }
  if (box) lines.push("  end");
  for (const e of d.edges) {
    const a = id.get(e.from);
    const b = id.get(e.to);
    if (!a || !b) continue;
    const arrow = e.style === "async" ? "-)" : e.style === "data" ? "-->>" : "->>";
    const label = [e.label, MARK[e.status ?? ""]?.trim()].filter(Boolean).join(" ");
    lines.push(`  ${a}${arrow}${b}: ${t(label) || "·"}`);
  }
  return lines;
}
