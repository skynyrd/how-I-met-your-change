import { type Answer, type ModelOption, modelLabel } from "@himyc/schema";

/** A model's readable name with its version: an alias as the engine resolves it today. */
export function labelFor(id: string, models: ModelOption[]): string {
  return models.find((m) => m.id === id)?.label ?? modelLabel(id);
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
