// `himyc settings`: the models every story and question uses, set once.
import {
  EffortLevel,
  EngineError,
  isExcludedModel,
  ModelSetting,
  type ModelSettings,
} from "@himyc/schema";
import type { Engine } from "@himyc/server";

export const SETTINGS_HELP = `Usage
  himyc settings                 show the models every story and question uses
  himyc settings [options]       change them (the browser's Settings page is the same)

Options
  --model <alias|name>           analysis and writing (opus, sonnet, fable, claude-opus-5-5…)
  --effort <level>               its effort: low, medium, high, xhigh, max, or "default"
  --sorting-model <name|same>    sorting the changes ("same": the analysis model)
  --sorting-effort <level>       its effort, or "default"
  --questions-model <name|same>  answering questions ("same": the analysis model)
  --questions-effort <level>     its effort, or "default"
  --explain-tests <on|off>       explain test code in stories (default off: tests are
                                 set aside under Other changes, and never sent)
  --reset                        back to the defaults (Opus everywhere, Claude Code's effort)
`;

type Flags = Partial<
  Record<
    | "model"
    | "effort"
    | "sorting-model"
    | "sorting-effort"
    | "questions-model"
    | "questions-effort"
    | "explain-tests",
    string
  >
> & { reset?: boolean };

/** A model flag: "same"/"default" clears it; anything else must be a model name. */
function model(value: string, flag: string): string | null {
  if (value === "same" || value === "default") return null;
  if (!ModelSetting.shape.model.safeParse(value).success)
    throw new EngineError("INPUT_INVALID", `Not a model name: ${value}`, {
      hint: `--${flag} takes an alias such as opus or a full name such as claude-opus-5-5.`,
    });
  if (isExcludedModel(value))
    throw new EngineError("INPUT_INVALID", `${value} is not used by this app`, {
      hint: "Choose Opus, Sonnet or Fable.",
    });
  return value;
}

function effort(value: string, flag: string): EffortLevel | null {
  if (value === "default") return null;
  const e = EffortLevel.safeParse(value);
  if (!e.success)
    throw new EngineError("INPUT_INVALID", `Not an effort: ${value}`, {
      hint: `--${flag} is one of low, medium, high, xhigh, max, or default.`,
    });
  return e.data;
}

/** Apply the flags to the saved settings; unset flags keep what is there. */
export function changedSettings(saved: ModelSettings, f: Flags): ModelSettings {
  if (f.reset) return {};
  const next: ModelSettings = structuredClone(saved);
  const set = (
    group: keyof ModelSettings,
    m: string | undefined,
    e: string | undefined,
    flag: string,
  ) => {
    const g = { ...next[group] };
    if (m !== undefined) {
      const v = model(m, `${flag}model`);
      if (v) g.model = v;
      else delete g.model;
    }
    if (e !== undefined) {
      const v = effort(e, `${flag}effort`);
      if (v) g.effort = v;
      else delete g.effort;
    }
    if (g.model || g.effort) next[group] = g;
    else delete next[group];
  };
  set("main", f.model, f.effort, "");
  set("light", f["sorting-model"], f["sorting-effort"], "sorting-");
  set("questions", f["questions-model"], f["questions-effort"], "questions-");
  return next;
}

export function renderSettings(engine: Engine): string {
  const { models, effective, explainTests } = engine.settings();
  const line = (
    name: string,
    e: { label: string; effort?: string },
    own: boolean,
    follows: boolean,
  ) =>
    `  ${name.padEnd(22)}${e.label} · ${e.effort ? `${e.effort} effort` : "Claude Code's default effort"}${follows && !own ? "  (same as analysis and writing)" : ""}`;
  return [
    "Models for every story and question",
    line("Analysis and writing", effective.main, true, false),
    line("Sorting the changes", effective.light, !!models.light, true),
    line("Answering questions", effective.questions, !!models.questions, true),
    "",
    `Explain the tests     ${explainTests ? "on" : "off (tests are set aside under Other changes)"}`,
    "",
    "Change them with himyc settings --help, or on the Settings page of the reader.",
    "",
  ].join("\n");
}

export function settingsCommand(engine: Engine, f: Flags): number {
  const { "explain-tests": tests, ...modelFlags } = f;
  if (tests !== undefined) {
    if (tests !== "on" && tests !== "off")
      throw new EngineError("INPUT_INVALID", `--explain-tests is on or off, not ${tests}`);
    engine.store.saveExplainTests(tests === "on");
  }
  if (f.reset) engine.store.saveExplainTests(false);
  const changing = f.reset || Object.values(modelFlags).some((v) => v !== undefined);
  if (changing) engine.saveModelSettings(changedSettings(engine.settings().models, modelFlags));
  process.stdout.write(renderSettings(engine));
  return 0;
}
