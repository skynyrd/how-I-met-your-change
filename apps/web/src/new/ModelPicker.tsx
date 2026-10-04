import type { EffortLevel, ModelChoice, ModelOption } from "@himyc/schema";
import { useEffect, useState } from "react";
import type { ApiDataSource } from "../data/source";
import { ModelOptions } from "./ModelOptions";
import { EFFORT_LEVELS } from "./modelChoice";
import styles from "./NewStory.module.css";

const GROUPS: { key: keyof ModelChoice; label: string; note: string; defaultModel: string }[] = [
  {
    key: "main",
    label: "Analysis and writing",
    note: "Investigates the repository, finds the concepts and writes every step.",
    defaultModel: "opus",
  },
  {
    key: "light",
    label: "Sorting the changes",
    note: "Reads every change once and sorts what matters. A fast model is usually enough.",
    defaultModel: "haiku",
  },
];

/** Model and effort per group of stages, passed to Claude Code as `--model` / `--effort`. */
export function ModelPicker({
  api,
  models: given,
  value,
  onChange,
}: {
  api: ApiDataSource;
  /** The models on offer, when the page already has them (else they are asked for). */
  models?: ModelOption[];
  value: ModelChoice;
  onChange: (c: ModelChoice) => void;
}) {
  const [fetched, setModels] = useState<ModelOption[]>([]);
  useEffect(() => {
    if (given) return;
    api
      .models()
      .then(setModels)
      .catch(() => setModels([]));
  }, [api, given]);
  const models = given ?? fetched;
  return (
    <fieldset className={styles.models}>
      <legend className={styles.stepTitle}>Models</legend>
      {GROUPS.map((g) => {
        const cur = value[g.key] ?? {};
        const set = (patch: { model?: string; effort?: EffortLevel | "" }) => {
          const next = { ...cur, ...patch };
          if (!next.model) delete next.model;
          if (!next.effort) delete next.effort;
          onChange({ ...value, [g.key]: next });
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
                <ModelOptions models={models} defaultModel={g.defaultModel} />
              </select>
            </label>
            <label className={styles.select}>
              <span className="visually-hidden">{g.label}: effort</span>
              <select
                value={cur.effort ?? ""}
                onChange={(e) => set({ effort: e.target.value as EffortLevel | "" })}
                aria-label={`${g.label}: effort`}
              >
                <option value="">Default effort</option>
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
      <p className={styles.hint}>
        Higher effort thinks longer and uses more of your plan's quota. Effort applies where the
        model supports it.
      </p>
    </fieldset>
  );
}
