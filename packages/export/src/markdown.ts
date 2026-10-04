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
  type DiagramSpec,
  type DiffBundle,
  type DiffLine,
  describeSource,
  type Hunk,
  type Inline,
  type InventoryIndex,
  indexInventory,
  modelLabel,
  parseRichText,
  type ResolvedRef,
  resolveRef,
} from "@himyc/schema";

export interface MarkdownOptions {
  /** Saved questions and answers to append (Epic 12). */
  answers?: Answer[];
  /** Most lines of one diff snippet before it is shortened (default 40). */
  maxSnippetLines?: number;
}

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

/** Which models wrote the story, by readable name ("Opus 5.5 and Haiku 4.5"). */
export function storyModels(story: ChangeStory): string[] {
  return [
    ...new Set(
      story.provenance.stages
        .filter((s) => s.runner !== "human")
        .map((s) => modelLabel(s.servedModel ?? s.model)),
    ),
  ];
}

const joinAnd = (xs: string[]) =>
  xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : (xs[0] ?? "");

class Writer {
  readonly idx: InventoryIndex;
  readonly refs = new Map<string, CodeRef>();
  readonly numeral = new Map<string, string>();
  readonly concepts = new Map<string, Concept>();
  readonly claims = new Map<string, Claim>();
  readonly claimsUsed: string[] = [];
  private readonly context = new Map<string, Map<number, string>>();
  readonly out: string[] = [];

  constructor(
    readonly story: ChangeStory,
    readonly bundle: DiffBundle,
    readonly maxLines: number,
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
  }

  push(...lines: string[]) {
    this.out.push(...lines, "");
  }

  resolve(refId: string): ResolvedRef | null {
    const ref = this.refs.get(refId);
    const r = ref ? resolveRef(ref, this.idx) : null;
    return r?.ok ? r.value : null;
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
    return xs
      .map((x) => {
        switch (x.t) {
          case "text":
            return x.v.replace(/</g, "&lt;");
          case "code":
            return inlineCode(x.v);
          case "em":
            return `*${this.inline(x.c)}*`;
          case "strong":
            return `**${this.inline(x.c)}**`;
          case "token":
            if (x.kind === "ref") return inlineCode(this.refLabel(x.id));
            if (x.kind === "concept") {
              const c = this.concepts.get(x.id);
              const n = this.numeral.get(x.id);
              return c ? `*${c.title}*${n ? ` (step ${n})` : ""}` : x.id;
            }
            // claims become footnotes with their evidence
            if (!this.claims.has(x.id)) return "";
            if (!this.claimsUsed.includes(x.id)) this.claimsUsed.push(x.id);
            return `[^${x.id}]`;
        }
        return "";
      })
      .join("")
      .replace(/ +([.,;:]|\[\^)/g, "$1")
      .replace(/ {2,}/g, " ");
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
    lines.forEach((l, i) => {
      if (interesting.has(l.id) || (interesting.size === 0 && l.kind !== "context"))
        for (let k = Math.max(0, i - 3); k <= Math.min(lines.length - 1, i + 3); k++) keep.add(k);
    });
    const out: (DiffLine | number)[] = [];
    let shown = 0;
    let skipped = 0;
    lines.forEach((l, i) => {
      if (keep.has(i) && shown < this.maxLines) {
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

  hunkSnippet(h: Hunk, interesting: Set<string>) {
    const file = this.idx.fileById.get(h.fileId);
    const section = h.header.replace(/^@@[^@]*@@\s?/, "").trim();
    const range = `lines ${h.newStart}–${h.newStart + Math.max(0, h.newLines - 1)}`;
    this.snippet(
      file?.path ?? h.fileId,
      section ? `${range} · ${inlineCode(section)}` : range,
      this.pick(h.lines, interesting),
    );
  }

  refSnippet(refId: string) {
    const r = this.resolve(refId);
    if (!r) return;
    if (r.isContext) {
      const m = this.context.get(r.ref.fileId);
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
    const id = new Map(d.nodes.map((n, i) => [n.id, `n${i}`]));
    const q = (s: string) => s.replace(/"/g, "#quot;").replace(/[<>]/g, " ");
    const mark: Record<string, string> = { added: " (new)", removed: " (removed)", failing: " ✕" };
    const lines = [d.kind === "state" || d.nodes.length <= 3 ? "flowchart LR" : "flowchart TD"];
    for (const n of d.nodes)
      lines.push(
        `  ${id.get(n.id)}["${q(n.label)}${n.sublabel ? `<br/><small>${q(n.sublabel)}</small>` : ""}${mark[n.status ?? ""] ?? ""}"]`,
      );
    for (const e of d.edges) {
      const a = id.get(e.from);
      const b = id.get(e.to);
      if (!a || !b) continue;
      const arrow = e.style === "async" || e.status === "removed" ? "-.->" : "-->";
      const label = [e.label, mark[e.status ?? ""]?.trim()].filter(Boolean).join(" ");
      lines.push(`  ${a} ${arrow}${label ? `|"${q(label)}"|` : ""} ${b}`);
    }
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
      } else if (b.type === "excerpt" && codeForRefs) {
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
    const st = this.bundle.inventory.stats;
    const parts = [
      `**${describeSource(s.source, { short: true })}**`,
      kind,
      ...(date ? [fmtDate(date)] : []),
      ...(s.meta.authors.length ? [s.meta.authors.map((a) => a.name).join(", ")] : []),
      `${st.files} file${st.files === 1 ? "" : "s"}, +${st.additions} −${st.deletions}`,
    ];
    this.push(`# ${this.rich(s.headline).replace(/\n+/g, " ")}`);
    this.push(parts.join(" · "));
    if (s.meta.title && s.meta.title !== s.headline) this.push(`> ${s.meta.title}`);
    if (s.status !== "complete")
      this.push(
        `> **${s.status === "partial" ? "Parts of this story could not be written." : `Story status: ${s.status}.`}**`,
      );
  }

  problem() {
    const p = this.story.problem;
    if (!p) return;
    this.push(`## ${this.numeral.get("problem")} · The problem`);
    this.push(`**${this.rich(p.headline)}**`);
    this.push(`*${PERSPECTIVE[p.perspective] ?? ""} — ${EVIDENCE[p.evidenceSummary] ?? ""}.*`);
    this.push(this.rich(p.affected));
    this.blocks(p.body, true);
    for (const r of this.citedRefs(p.body)) this.refSnippet(r);
  }

  solution() {
    const s = this.story.solution;
    if (!s) return;
    this.push(`## ${this.numeral.get("solution")} · The solution`);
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
    this.push(`## ${this.numeral.get(c.id)} · ${c.title}`);
    if (c.kicker) this.push(`*${c.kicker}*`);
    this.push(`**${this.rich(c.thesis)}**`);
    this.blocks(c.body, false);
    if (c.why) this.push(`**Why this way.** ${this.rich(c.why)}`);

    // the code: the hunks of its units, refs and notes; notes under their hunk
    const hunkIds: string[] = [];
    const add = (id: string | undefined) => id && !hunkIds.includes(id) && hunkIds.push(id);
    const notes = (c.presentation.annotations ?? []).filter((a) => this.idx.lineById.has(a.at));
    for (const a of notes) add(a.at.split(".").slice(0, 2).join("."));
    for (const u of c.unitIds) for (const h of this.idx.unitById.get(u)?.hunkIds ?? []) add(h);
    const contextRefs: string[] = [];
    const interesting = new Set<string>(notes.map((a) => a.at));
    for (const r of c.refs) {
      const res = this.resolve(r.id);
      if (!res) continue;
      if (res.isContext) contextRefs.push(r.id);
      else add(res.lines[0]?.id.split(".").slice(0, 2).join("."));
      for (const l of res.emphasisLineIds) interesting.add(l);
    }
    for (const u of c.unitIds)
      for (const l of this.idx.unitById.get(u)?.lineIds ?? []) interesting.add(l);
    if (!hunkIds.length && !contextRefs.length) return this.bridge(c);

    this.push("**In the code**");
    let n = 0;
    for (const id of hunkIds) {
      const h = this.idx.hunkById.get(id);
      if (!h) continue;
      this.hunkSnippet(h, interesting);
      const here = notes.filter((a) => a.at.startsWith(`${h.id}.`));
      if (here.length)
        this.push(
          here
            .map((a) => {
              const l = this.idx.lineById.get(a.at)!;
              const where =
                l.kind === "del" ? `line ${l.oldNo} (before)` : `line ${l.newNo ?? l.oldNo}`;
              return `${++n}. **${where}** — ${this.rich(a.text).replace(/\n+/g, " ")}`;
            })
            .join("\n"),
        );
    }
    for (const r of contextRefs) this.refSnippet(r);
    this.bridge(c);
  }

  bridge(c: Concept) {
    if (c.bridge.learned) this.push(`> *You now know:* ${this.rich(c.bridge.learned)}`);
  }

  synthesis() {
    const s = this.story.synthesis;
    if (!s) return;
    const a = s.answers;
    this.push(`## ${this.numeral.get("fits")} · The big picture`);
    this.push(this.rich(s.summary));
    this.mermaid(s.flow);
    const pieces = a.keyPieces
      .map((k) => {
        const n = this.numeral.get(k.conceptId);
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
    this.push(
      qa
        .map(([q, ans], i) => `${i + 1}. **${q}** ${ans.replace(/\n\n+/g, "\n   ").trimEnd()}`)
        .join("\n"),
    );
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
      const c = this.concepts.get(id.replace(/^c-/, ""));
      return c ? `*${c.title}*` : id;
    };
    this.push("## Questions asked about this story");
    for (const a of done) {
      this.push(
        `**${a.question.replace(/\s+/g, " ").trim()}**  `,
        `<sub>About ${stepName(a.stepId)}${a.note ? `, note ${a.note.n}` : ""} · answered by ${modelLabel(a.model)}${a.effort ? ` (${a.effort} effort)` : ""} · ${fmtDate(a.createdAt)}</sub>`,
      );
      this.push(a.answer.trim());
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
      const c = this.claims.get(id)!;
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

  colophon() {
    const p = this.story.provenance;
    const models = storyModels(this.story);
    const by = models.length
      ? `written by ${joinAnd(models)}${p.stages.some((s) => s.runner === "claude-code-cli") ? " through Claude Code" : ""}`
      : "written by hand";
    this.push("---");
    this.push(
      `<sub>Generated with How I Met Your Change · ${by} · ${fmtDate(p.generatedAt)} · pipeline ${p.pipelineVersion}</sub>`,
    );
  }
}

/** The whole story as Markdown. */
export function storyToMarkdown(
  story: ChangeStory,
  bundle: DiffBundle,
  opts: MarkdownOptions = {},
): string {
  const w = new Writer(story, bundle, opts.maxSnippetLines ?? 40);
  w.header();
  w.problem();
  w.solution();
  for (const id of story.teachingOrder) {
    const c = w.concepts.get(id);
    if (c) w.concept(c);
  }
  w.synthesis();
  w.otherChanges();
  w.questions(opts.answers ?? []);
  w.colophon();
  w.footnotes();
  return `${w.out
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()}\n`;
}
