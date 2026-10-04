import { modelLabel, type StageRecord } from "@himyc/schema";

/**
 * Which models wrote the story and which sorted the changes, with versions
 * and effort: "Written by Opus 5.5 (xhigh) · sorted by Haiku 4.5". The model
 * that answered (servedModel) wins over the one asked for ("opus").
 */
export function modelsLine(stages: StageRecord[]): string {
  const label = (s: StageRecord) =>
    `${modelLabel(s.servedModel ?? s.model)}${s.effort ? ` (${s.effort})` : ""}`;
  const names = (list: StageRecord[]) => [...new Set(list.map(label))].join(" and ");
  const used = stages.filter((s) => s.runner !== "human" && s.model.trim() !== "");
  const sorting = used.filter((s) => s.name.startsWith("triage"));
  const writing = used.filter((s) => !s.name.startsWith("triage"));
  return [
    writing.length ? `Written by ${names(writing)}` : "",
    sorting.length ? `${writing.length ? "sorted" : "Sorted"} by ${names(sorting)}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
