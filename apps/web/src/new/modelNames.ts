import { type Answer, type ModelOption, modelLabel } from "@himyc/schema";

/** A model's readable name with its version: an alias as the engine resolves it today. */
export function labelFor(id: string, models: ModelOption[]): string {
  return models.find((m) => m.id === id)?.label ?? modelLabel(id);
}

/** The order model families are offered in, in every group of the picker. */
const FAMILIES = ["opus", "sonnet", "haiku", "fable"];

function familyRank(id: string): number {
  const i = FAMILIES.findIndex((f) => new RegExp(`(^|-)${f}(-|$)`, "i").test(id));
  return i === -1 ? FAMILIES.length : i;
}

/** Models in the picker's order: Opus, Sonnet, Haiku, Fable, then anything else (stable). */
export function byFamily<T extends { id: string }>(models: T[]): T[] {
  return models
    .map((m, i) => ({ m, i, rank: familyRank(m.id) }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map((x) => x.m);
}

/**
 * An option's text: an alias says it follows new versions ("Opus 5.5 · always
 * the latest"); a pinned version shows its exact id ("Opus 5.5 — claude-opus-5-5"),
 * so the two never look alike.
 */
export function optionLabel(m: ModelOption, pinned: boolean): string {
  if (pinned) return m.label === m.id ? m.id : `${m.label} — ${m.id}`;
  return m.note ? `${m.label} · ${m.note}` : m.label;
}

/** "Sonnet 5.5 · low effort · 12s · read src/a.ts": who answered a question, and how. */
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

/** "Haiku 4.5 at high" for a recent call: the model that answered, else the one asked for. */
export function callModel(c: { model?: string; servedModel?: string; effort?: string }): string {
  const m = c.servedModel ?? c.model;
  if (!m) return "—";
  return `${modelLabel(m)}${c.effort ? ` at ${c.effort}` : ""}`;
}
