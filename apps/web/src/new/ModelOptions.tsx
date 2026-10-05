import { isModelAlias, type ModelOption } from "@himyc/schema";
import { byFamily, labelFor, optionLabel } from "./modelNames";

/**
 * The <option>s of a model <select>: the default (named with its version),
 * then the aliases that follow new versions, then fixed versions with their
 * exact id; both groups in the same order (Opus, Sonnet, Fable).
 */
export function ModelOptions({
  models,
  defaultModel,
  defaultLabel,
}: {
  models: ModelOption[];
  defaultModel: string;
  /** What the empty choice means, when it is not "Default · <model>". */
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
