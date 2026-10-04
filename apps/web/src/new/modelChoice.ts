import type { EffortLevel, ModelChoice } from "@himyc/schema";
import { useCallback, useState } from "react";

const KEY = "himyc-model-choice";

export const EFFORT_LEVELS: EffortLevel[] = ["low", "medium", "high", "xhigh", "max"];

function load(): ModelChoice {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as ModelChoice;
  } catch {
    return {};
  }
}

/** The last model/effort choice, remembered in this browser (a per-viewer convenience). */
export function useModelChoice(): [ModelChoice, (c: ModelChoice) => void] {
  const [choice, setChoice] = useState<ModelChoice>(load);
  const update = useCallback((c: ModelChoice) => {
    setChoice(c);
    try {
      localStorage.setItem(KEY, JSON.stringify(c));
    } catch {}
  }, []);
  return [choice, update];
}

/** Drops empty fields so the engine keeps its defaults (and story ids stay stable). */
export function cleanChoice(c: ModelChoice): ModelChoice {
  const part = (p: ModelChoice["main"]) =>
    p && (p.model || p.effort)
      ? { ...(p.model ? { model: p.model } : {}), ...(p.effort ? { effort: p.effort } : {}) }
      : undefined;
  const main = part(c.main);
  const light = part(c.light);
  return { ...(main ? { main } : {}), ...(light ? { light } : {}) };
}
