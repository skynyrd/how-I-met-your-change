import { highestEffort, modelLabel, type StageRecord } from "@himyc/schema";

/**
 * Which models wrote the story and which sorted the changes, with versions
 * and effort: "Written by Opus 5.5 (xhigh) · sorted by Haiku 4.5". The model
 * that answered (servedModel) wins over the one asked for ("opus").
 */
export function modelsLine(stages: StageRecord[]): string {
  // one entry per model, at the effort chosen for it (narrow calls run capped below it)
  const names = (list: StageRecord[]) => {
    const by = new Map<string, StageRecord[]>();
    for (const s of list) {
      const name = modelLabel(s.servedModel ?? s.model);
      by.set(name, [...(by.get(name) ?? []), s]);
    }
    return [...by]
      .map(([name, group]) => {
        const effort = highestEffort(group.map((s) => s.effort));
        return `${name}${effort ? ` (${effort})` : ""}`;
      })
      .join(" and ");
  };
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
