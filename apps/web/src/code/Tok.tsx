import type { Tok } from "./highlight";

/** One highlighted token, colored by the active theme's `--syn-*` variables. */
export function TokSpan({ t }: { t: Tok }) {
  return (
    <span
      style={{
        color: `var(--syn-${t.cls})`,
        ...(t.bold ? { fontWeight: "var(--syn-bold)" as never } : {}),
        ...(t.italic ? { fontStyle: "italic" } : {}),
      }}
    >
      {t.content}
    </span>
  );
}
