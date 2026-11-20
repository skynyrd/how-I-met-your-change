import { isModelAlias, type ModelOption } from "@himyc/schema";
import { byFamily, labelFor, optionLabel } from "./modelNames";

/** The default, then aliases that follow new versions, then pinned versions with their id. */
export function ModelOptions({
  models,
  defaultModel,
  defaultLabel,
}: {
  models: ModelOption[];
  defaultModel: string;
  /** Overrides "Default · <model>" for the empty choice. */
  defaultLabel?: string;
}) {
  const latest = byFamily(models.filter((m) => isModelAlias(m.id)));
  const pinned = byFamily(models.filter((m) => !isModelAlias(m.id)));
  return (
    <>
      <option value="">{defaultLabel ?? `Default · ${labelFor(defaultModel, models)}`}</option>
      {latest.length ? (
        <optgroup label="Follows new versions">
          {latest.map((m) => (
            <option key={m.id} value={m.id}>
              {optionLabel(m, false)}
            </option>
          ))}
        </optgroup>
      ) : null}
      {pinned.length ? (
        <optgroup label="A fixed version">
          {pinned.map((m) => (
            <option key={m.id} value={m.id}>
              {optionLabel(m, true)}
            </option>
          ))}
        </optgroup>
      ) : null}
    </>
  );
}
