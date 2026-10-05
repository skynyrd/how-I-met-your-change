import type { EffortLevel, ModelOption, ModelSettings, SettingsResponse } from "@himyc/schema";
import { Card, NativeSelect, Text, ThemeIcon } from "@mantine/core";
import { IconMessageQuestion, IconSparkles, IconStack2 } from "@tabler/icons-react";
import type { ReactNode } from "react";
import styles from "../settings/SettingsPage.module.css";
import { ModelOptions } from "./ModelOptions";
import { EFFORT_LEVELS } from "./modelChoice";

const GROUPS: {
  key: keyof ModelSettings;
  label: string;
  note: string;
  follows: boolean;
  icon: ReactNode;
}[] = [
  {
    key: "main",
    label: "Analysis and writing",
    note: "Investigates the repository, finds the concepts and writes every step.",
    follows: false,
    icon: <IconSparkles size={18} stroke={1.8} />,
  },
  {
    key: "light",
    label: "Sorting the changes",
    note: "Reads every change once and sorts what matters.",
    follows: true,
    icon: <IconStack2 size={18} stroke={1.8} />,
  },
  {
    key: "questions",
    label: "Answering questions",
    note: "Answers what you ask about a story, a step or a note.",
    follows: true,
    icon: <IconMessageQuestion size={18} stroke={1.8} />,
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
    <fieldset className={styles.groups} disabled={disabled}>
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
        const runs = effective?.[g.key];
        return (
          <Card key={g.key} className={styles.group}>
            <div className={styles.groupText}>
              <ThemeIcon variant="light" size={34} radius="md" className={styles.groupIcon}>
                {g.icon}
              </ThemeIcon>
              <div className={styles.groupWords}>
                <h2 className={styles.groupTitle}>{g.label}</h2>
                <Text size="sm" c="dimmed">
                  {g.note}
                </Text>
                {runs ? (
                  <Text size="xs" c="dimmed" mt={6}>
                    Runs as <span className={styles.runs}>{effectiveText(runs)}</span>
                  </Text>
                ) : null}
              </div>
            </div>
            <div className={styles.selects}>
              <NativeSelect
                label="Model"
                aria-label={`${g.label}: model`}
                className={styles.model}
                value={cur.model ?? ""}
                onChange={(e) => set({ model: e.currentTarget.value })}
              >
                <ModelOptions
                  models={models}
                  defaultModel="opus"
                  {...(g.follows ? { defaultLabel: `Same as analysis · ${main}` } : {})}
                />
              </NativeSelect>
              <NativeSelect
                label="Effort"
                aria-label={`${g.label}: effort`}
                className={styles.effort}
                value={cur.effort ?? ""}
                onChange={(e) => set({ effort: e.currentTarget.value as EffortLevel | "" })}
              >
                <option value="">
                  {g.follows && !cur.model ? "Same as analysis" : "Default effort"}
                </option>
                {EFFORT_LEVELS.map((e) => (
                  <option key={e} value={e}>
                    {e}
                  </option>
                ))}
              </NativeSelect>
            </div>
          </Card>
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
