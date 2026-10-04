import { isModelAlias, type ModelOption } from "@himyc/schema";
import { labelFor } from "./modelNames";

/**
 * The <option>s of a model <select>: the default (named with its version),
 * then the aliases that follow new versions, then fixed versions.
 */
export function ModelOptions({
  models,
  defaultModel,
}: {
  models: ModelOption[];
  defaultModel: string;
}) {
  const latest = models.filter((m) => isModelAlias(m.id));
  const pinned = models.filter((m) => !isModelAlias(m.id));
  return (
    <>
      <option value="">Default · {labelFor(defaultModel, models)}</option>
      {latest.length ? (
        <optgroup label="Follows new versions">
          {latest.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
              {m.note ? ` · ${m.note}` : ""}
            </option>
          ))}
        </optgroup>
      ) : null}
      {pinned.length ? (
        <optgroup label="A fixed version">
          {pinned.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </optgroup>
      ) : null}
    </>
  );
}
