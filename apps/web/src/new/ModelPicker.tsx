import type { EffortLevel, ModelOption, ModelSettings, SettingsResponse } from "@himyc/schema";
import { ModelOptions } from "./ModelOptions";
import { EFFORT_LEVELS } from "./modelChoice";
import styles from "./NewStory.module.css";

const GROUPS: { key: keyof ModelSettings; label: string; note: string; follows: boolean }[] = [
  {
    key: "main",
    label: "Analysis and writing",
    note: "Investigates the repository, finds the concepts and writes every step.",
    follows: false,
  },
  {
    key: "light",
    label: "Sorting the changes",
    note: "Reads every change once and sorts what matters.",
    follows: true,
  },
  {
    key: "questions",
    label: "Answering questions",
    note: "Answers what you ask about a story, a step or a note.",
    follows: true,
  },
];

/**
 * The models for every story and question: one model and effort per group
 * of calls, passed to Claude Code as `--model` / `--effort`. Sorting and
 * questions follow the analysis model unless given their own.
 */
export function ModelSettingsForm({
  models,
  value,
  effective,
  onChange,
  disabled,
}: {
  models: ModelOption[];
  value: ModelSettings;
  effective: SettingsResponse["effective"] | undefined;
  onChange: (c: ModelSettings) => void;
  disabled?: boolean;
}) {
  const main = effective?.main.label ?? "Opus";
  return (
    <fieldset className={styles.models} disabled={disabled}>
      <legend className="visually-hidden">Models</legend>
      {GROUPS.map((g) => {
        const cur = value[g.key] ?? {};
        const set = (patch: { model?: string; effort?: EffortLevel | "" }) => {
          const next = { ...cur, ...patch };
          if (!next.model) delete next.model;
          if (!next.effort) delete next.effort;
          const all = { ...value, [g.key]: next };
          if (!next.model && !next.effort) delete all[g.key];
          onChange(all);
        };
        return (
          <div key={g.key} className={styles.modelRow}>
            <div className={styles.modelLabel}>
              <span>{g.label}</span>
              <span className={styles.modelNote}>{g.note}</span>
            </div>
            <label className={styles.select}>
              <span className="visually-hidden">{g.label}: model</span>
              <select
                value={cur.model ?? ""}
                onChange={(e) => set({ model: e.target.value })}
                aria-label={`${g.label}: model`}
              >
                <ModelOptions
                  models={models}
                  defaultModel="opus"
                  {...(g.follows ? { defaultLabel: `Same as analysis · ${main}` } : {})}
                />
              </select>
            </label>
            <label className={styles.select}>
              <span className="visually-hidden">{g.label}: effort</span>
              <select
                value={cur.effort ?? ""}
                onChange={(e) => set({ effort: e.target.value as EffortLevel | "" })}
                aria-label={`${g.label}: effort`}
              >
                <option value="">
                  {g.follows && !cur.model ? "Same as analysis" : "Default effort"}
                </option>
                {EFFORT_LEVELS.map((e) => (
                  <option key={e} value={e}>
                    {e}
                  </option>
                ))}
              </select>
            </label>
          </div>
        );
      })}
    </fieldset>
  );
}

/** "Opus 5.5 · xhigh effort": one group as it will run. */
export function effectiveText(e: { label: string; effort?: string | undefined }): string {
  return `${e.label} · ${e.effort ? `${e.effort} effort` : "default effort"}`;
}

/** "Opus 5.5 · xhigh effort, sorting with Sonnet 5.5 · default effort" for the start line. */
export function modelsSummary(e: SettingsResponse["effective"]): string {
  const main = effectiveText(e.main);
  const sorting = effectiveText(e.light);
  return sorting === main
    ? `${main} for the analysis, writing and sorting`
    : `${main}; sorting with ${sorting}`;
}
