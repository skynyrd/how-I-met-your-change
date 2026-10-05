// `himyc usage [story]`: what each model call of a story used, in tokens.
import {
  type ChangeStory,
  describeSource,
  EngineError,
  modelLabel,
  type StageRecord,
} from "@himyc/schema";
import type { Store } from "@himyc/store";
import { libraryId } from "./export";

/** 1234 → "1.2k", 123456 → "123k". */
export function tokens(n: number | undefined): string {
  if (n === undefined) return "–";
  if (n < 1000) return String(n);
  return n < 100_000 ? `${(n / 1000).toFixed(1)}k` : `${Math.round(n / 1000)}k`;
}

const sum = (stages: StageRecord[], pick: (s: StageRecord) => number | undefined) =>
  stages.reduce((a, s) => a + (pick(s) ?? 0), 0);

/** The calls that cost something this time (cached stages were free). */
const paid = (story: ChangeStory) =>
  story.provenance.stages.filter((s) => !s.cached && s.runner !== "human");

/** "Model use: 120k tokens in (34% read from cache) · 20.1k out", or "" without counts. */
export function usageLine(story: ChangeStory): string {
  const calls = paid(story);
  if (!calls.some((s) => s.inputTokens !== undefined)) return "";
  const input = sum(calls, (s) => s.inputTokens);
  const cached = sum(calls, (s) => s.cachedInputTokens);
  const output = sum(calls, (s) => s.outputTokens);
  const share = input && cached ? ` (${Math.round((cached / input) * 100)}% read from cache)` : "";
  return `Model use: ${tokens(input)} tokens in${share} · ${tokens(output)} out`;
}

/** One line per model call, then the totals. */
export function renderUsage(story: ChangeStory): string {
  const rows = story.provenance.stages.filter((s) => s.runner !== "human");
  if (!rows.length) return `${story.headline}\nThis story was written by hand: no model calls.\n`;
  const table = [
    ["call", "model", "effort", "input", "cached", "output", "turns", ""],
    ...rows.map((s) => [
      s.name,
      modelLabel(s.servedModel ?? s.model),
      s.effort ?? "",
      s.cached ? "" : tokens(s.inputTokens),
      s.cached ? "" : tokens(s.cachedInputTokens),
      s.cached ? "" : tokens(s.outputTokens),
      s.cached || s.turns === undefined ? "" : String(s.turns),
      s.cached ? "from the stage cache, free" : s.repaired ? "needed a second full call" : "",
    ]),
  ];
  const widths = table[0]!.map((_, i) => Math.max(...table.map((r) => r[i]!.length)));
  const right = new Set([3, 4, 5, 6]);
  const line = (r: string[]) =>
    r
      .map((c, i) => (right.has(i) ? c.padStart(widths[i]!) : c.padEnd(widths[i]!)))
      .join("  ")
      .trimEnd();
  const calls = paid(story);
  const cost = sum(calls, (s) => s.costUsd);
  return [
    story.headline,
    `${describeSource(story.source)} · told ${story.provenance.generatedAt.slice(0, 10)}`,
    "",
    ...table.map(line),
    "",
    `${calls.length} model call${calls.length === 1 ? "" : "s"}${rows.length > calls.length ? ` (${rows.length - calls.length} served from the stage cache)` : ""}`,
    ...(calls.length
      ? [usageLine(story) || "Claude Code reported no token counts for these calls."]
      : []),
    ...(cost ? [`~$${cost.toFixed(2)} of plan usage (Claude Code's estimate)`] : []),
    "",
  ].join("\n");
}

export function usageCommand(store: Store, target: string | undefined): number {
  const id = target ? libraryId(store, target) : store.listStories()[0]?.id;
  const saved = id ? store.loadStory(id) : undefined;
  if (!saved)
    throw new EngineError(
      "INPUT_INVALID",
      target ? `No story “${target}” in your library` : "No stories yet",
      { hint: "`himyc ls` lists your stories; give the start of one's id." },
    );
  process.stdout.write(renderUsage(saved.story));
  return 0;
}
