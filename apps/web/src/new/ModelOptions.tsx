import { isModelAlias, type ModelOption } from "@himyc/schema";
import { byFamily, labelFor, optionLabel } from "./modelNames";

/**
 * The <option>s of a model <select>: the default (named with its version),
 * then the aliases that follow new versions, then fixed versions with their
 * exact id; both groups in the same order (Opus, Sonnet, Haiku, Fable).
 */
export function ModelOptions({
  models,
  defaultModel,
}: {
  models: ModelOption[];
  defaultModel: string;
}) {
  const latest = byFamily(models.filter((m) => isModelAlias(m.id)));
  const pinned = byFamily(models.filter((m) => !isModelAlias(m.id)));
  return (
    <>
      <option value="">Default · {labelFor(defaultModel, models)}</option>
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
