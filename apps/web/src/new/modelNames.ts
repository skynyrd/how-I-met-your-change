import { type Answer, type ModelOption, modelLabel } from "@himyc/schema";

/** For an alias, the name of the model it resolves to today. */
export function labelFor(id: string, models: ModelOption[]): string {
  return models.find((m) => m.id === id)?.label ?? modelLabel(id);
}

const FAMILIES = ["opus", "sonnet", "haiku", "fable"];

function familyRank(id: string): number {
  const i = FAMILIES.findIndex((f) => new RegExp(`(^|-)${f}(-|$)`, "i").test(id));
  return i === -1 ? FAMILIES.length : i;
}

/** Stable sort: Opus, Sonnet, Haiku, Fable, then anything else. */
export function byFamily<T extends { id: string }>(models: T[]): T[] {
  return models
    .map((m, i) => ({ m, i, rank: familyRank(m.id) }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map((x) => x.m);
}

/**
 * "Opus 5.5 · always the latest" for an alias, "Opus 5.5 (claude-opus-5-5)" for
 * a pinned version, so the two never look alike.
 */
export function optionLabel(m: ModelOption, pinned: boolean): string {
  if (pinned) return m.label === m.id ? m.id : `${m.label} (${m.id})`;
  return m.note ? `${m.label} · ${m.note}` : m.label;
}

/** "Sonnet 5.5 · low effort · 12s · read src/a.ts" */
export function answerMeta(a: Answer): string {
  return [
    modelLabel(a.servedModel ?? a.model),
    a.effort ? `${a.effort} effort` : "",
    a.durationMs ? `${Math.max(1, Math.round(a.durationMs / 1000))}s` : "",
    a.filesRead.length ? `read ${a.filesRead.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** "Haiku 4.5 at high": the model that answered, else the one asked for. */
export function callModel(c: { model?: string; servedModel?: string; effort?: string }): string {
  const m = c.servedModel ?? c.model;
  if (!m) return "-";
  return `${modelLabel(m)}${c.effort ? ` at ${c.effort}` : ""}`;
}
