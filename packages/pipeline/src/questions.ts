// Contextual questions (Epic 12): answer a reader's question about one step of
// a story, from the story, the step's code, and (when the repository is
// reachable) read-only RepoTools.
import { packUnits } from "@himyc/inventory";
import type { ModelRouter, RunnerEvent, ToolCallRecord, Usage } from "@himyc/models";
import {
  type ChangeStory,
  type DiffBundle,
  indexInventory,
  resolveRef,
  richTextToPlain,
} from "@himyc/schema";
import { changeHeader, section } from "./context";
import { STE } from "./prompts";
import { ContextRegistry, type RepoReader, repoTools } from "./repo-tools";

export const QUESTION_SYSTEM = `You explain a code change to a developer who is reading a story about it, step by step. They ask a question about the step in front of them.

- Answer the question directly first, in plain words. Then, only if it helps, the supporting detail.
- Be concise: usually 60–180 words. Use short paragraphs; a list only when the answer is a list.
- Point at code as path:line (e.g. src/payments/service.ts:41). Quote at most a few lines, in fenced code blocks.
- Use only what you are given or what you read with the tools. If the answer is not in the code or the story, say what is unknown and what would settle it — never guess as if it were fact.
- When you read with the tools, ask for every read you already know you need in one turn (several calls at once), and read line ranges rather than whole files when you know where to look: every turn re-reads the conversation so far.
- You explain; you do not review. Don't suggest improvements or find bugs unless the question asks for that.
- Write Markdown: paragraphs, \`inline code\`, fenced code blocks, "- " lists, **bold**. No headings, no tables, no HTML.

${STE}`;

export interface QuestionFocus {
  /** "problem", "solution", "c-C2", "fits", "other" — a step of the story. */
  stepId?: string;
  /** A walkthrough note the reader was looking at. */
  note?: { n: number; text: string };
}

export interface AskOptions extends QuestionFocus {
  router: ModelRouter;
  story: ChangeStory;
  bundle: DiffBundle;
  question: string;
  /** Earlier questions and answers in the same thread, oldest first. */
  history?: { question: string; answer: string }[];
  reader?: RepoReader;
  signal?: AbortSignal;
  onDelta?: (text: string) => void;
  onEvent?: (e: RunnerEvent) => void;
  onTool?: (call: ToolCallRecord) => void;
}

export interface AskResult {
  text: string;
  /** The model that was asked for ("sonnet"). */
  model: string;
  /** The model that answered ("claude-sonnet-5-5"), when the runner reports it. */
  servedModel?: string;
  effort?: string;
  usage: Usage;
  filesRead: string[];
}

const QUESTION_BUDGET = { maxCalls: 8, maxBytes: 120_000 };

/** Story RichText as plain text, with code refs spelled out as path:lines. */
function plain(text: string | undefined, story: ChangeStory, bundle: DiffBundle): string {
  if (!text) return "";
  const idx = indexInventory(bundle.inventory, bundle.contextFiles);
  const refs = new Map(
    [...(story.storyRefs ?? []), ...story.concepts.flatMap((c) => c.refs)].map((r) => [r.id, r]),
  );
  const withRefs = text.replace(/\{\{ref:(R\d+)\}\}/g, (_, id: string) => {
    const r = refs.get(id);
    const res = r ? resolveRef(r, idx) : null;
    return res?.ok ? `${res.value.path}:${res.value.startLine}-${res.value.endLine}` : "";
  });
  return richTextToPlain(withRefs.replace(/\{\{(claim|concept):[^}]+\}\}/g, ""));
}

/** What the model needs to know: the whole story briefly, the focused step in full. */
export function questionContext(o: Omit<AskOptions, "router" | "question">): string {
  const s = o.story;
  const p = (t: string | undefined) => plain(t, s, o.bundle);
  const overview = [
    `Story headline: ${p(s.headline)}`,
    s.problem ? `Problem: ${p(s.problem.headline)} (affected: ${p(s.problem.affected)})` : "",
    s.solution ? `Solution: ${p(s.solution.headline)} — ${p(s.solution.whyItWorks)}` : "",
    ...s.teachingOrder.map((id, i) => {
      const c = s.concepts.find((x) => x.id === id);
      return c ? `Step ${i + 3} (${c.id}): ${c.title} — ${p(c.thesis)}` : "";
    }),
  ]
    .filter(Boolean)
    .join("\n");

  const parts = [changeHeader(s.source, s.meta), section("story_overview", overview)];

  const step = o.stepId ?? "";
  const concept = step.startsWith("c-") ? s.concepts.find((c) => `c-${c.id}` === step) : undefined;
  let units: string[] = [];
  if (concept) {
    parts.push(
      section(
        "this_step",
        [
          `${concept.title}`,
          p(concept.thesis),
          ...concept.body.map((b) => ("text" in b ? p(b.text) : "")),
          concept.why ? `Why this way: ${p(concept.why)}` : "",
          ...(concept.presentation.annotations ?? []).map(
            (a, i) => `Note ${i + 1} (at ${a.at}): ${a.text}`,
          ),
        ]
          .filter(Boolean)
          .join("\n\n"),
      ),
    );
    units = [...concept.unitIds, ...concept.supportingUnitIds];
  } else if (step === "problem" && s.problem) {
    parts.push(
      section(
        "this_step",
        [p(s.problem.headline), ...s.problem.body.map((b) => ("text" in b ? p(b.text) : ""))].join(
          "\n\n",
        ),
      ),
    );
  } else if (step === "solution" && s.solution) {
    parts.push(
      section(
        "this_step",
        [
          p(s.solution.headline),
          ...s.solution.body.map((b) => ("text" in b ? p(b.text) : "")),
          p(s.solution.whyItWorks),
        ].join("\n\n"),
      ),
    );
  } else if (step === "fits" && s.synthesis) {
    parts.push(
      section(
        "this_step",
        [
          p(s.synthesis.summary),
          ...Object.values(s.synthesis.answers).map((a) => (typeof a === "string" ? p(a) : "")),
        ].join("\n\n"),
      ),
    );
  } else if (step === "other") {
    parts.push(
      section("this_step", s.otherChanges.map((g) => `${g.label}: ${g.reason}`).join("\n")),
    );
    units = s.otherChanges.flatMap((g) => g.unitIds);
  }
  // with no step in focus, or a step without its own code: the story's main code
  if (!units.length) units = s.concepts.flatMap((c) => c.unitIds);
  if (o.note) parts.push(section("the_note_being_read", `Note ${o.note.n}: ${p(o.note.text)}`));
  parts.push(
    section(
      "code",
      packUnits(o.bundle.inventory, units, 12_000, { context: 4, maxLines: 200 }).text || "(none)",
    ),
  );
  if (o.history?.length)
    parts.push(
      section(
        "earlier_in_this_thread",
        o.history
          .slice(-4)
          .map((h) => `Q: ${h.question}\nA: ${h.answer}`)
          .join("\n\n"),
      ),
    );
  return parts.join("\n\n");
}

export async function answerQuestion(o: AskOptions): Promise<AskResult> {
  const routed = o.router.for("questions");
  const registry = new ContextRegistry("investigation");
  const filesRead = new Set<string>();
  const res = await routed.generateText({
    system: QUESTION_SYSTEM,
    messages: [
      {
        role: "user",
        content: `${questionContext(o)}\n\n${section("question", o.question)}${o.reader ? "\n\nYou may read the repository with the tools when the code above is not enough." : ""}`,
      },
    ],
    ...(o.reader
      ? { tools: { defs: repoTools(o.reader, registry), budget: QUESTION_BUDGET } }
      : {}),
    ...(o.signal ? { signal: o.signal } : {}),
    onEvent: (e) => {
      if (e.type === "text") o.onDelta?.(e.delta);
      else if (e.type === "tool") {
        const path = (e.call.args as { path?: string }).path;
        if (path) filesRead.add(path);
        o.onTool?.(e.call);
      } else o.onEvent?.(e);
    },
    meta: { stage: "question" },
  });
  return {
    text: res.text.trim(),
    model: routed.model,
    ...(res.servedModel ? { servedModel: res.servedModel } : {}),
    ...(routed.effort ? { effort: routed.effort } : {}),
    usage: res.usage,
    filesRead: [...filesRead],
  };
}
