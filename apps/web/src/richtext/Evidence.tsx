import type { EvidenceSource } from "@himyc/schema";
import { useStory } from "../story/context";
import styles from "./Evidence.module.css";

const LEVEL_TEXT = {
  observed: "Observed",
  inferred: "Inferred",
  uncertain: "Uncertain",
} as const;

function sourceLabel(s: EvidenceSource, refLabel: (id: string) => string): string {
  if ("codeRef" in s)
    return `${s.kind === "test" ? "In the tests" : "In the code"}, ${refLabel(s.codeRef)}`;
  switch (s.kind) {
    case "pr-description":
      return "From the PR description";
    case "commit-message":
      return "From the commit message";
    case "issue":
      return `From issue ${s.ref}`;
    default:
      return "From a review comment";
  }
}

/** Evidence for one claim, set as a marginal note under its paragraph (D3.6). */
export function EvidenceNote({ claimId, onClose }: { claimId: string; onClose: () => void }) {
  const { model, focusRef } = useStory();
  const claim = model.claims.get(claimId);
  if (!claim) return null;
  const ev = claim.evidence;
  return (
    <aside className={styles.note} data-level={ev.level} aria-label={`Evidence for: ${claim.text}`}>
      <div className={styles.head}>
        <span className={styles.level}>{LEVEL_TEXT[ev.level]}</span>
        <button
          type="button"
          className={styles.close}
          onClick={onClose}
          aria-label="Close evidence"
        >
          ×
        </button>
      </div>
      {ev.sources.map((s, i) => (
        <div key={i} className={styles.source}>
          {"quote" in s && s.quote && !("codeRef" in s) ? (
            <blockquote className={styles.quote}>“{s.quote}”</blockquote>
          ) : null}
          <div className={styles.cite}>
            {"codeRef" in s ? (
              <button type="button" className={styles.citeRef} onClick={() => focusRef(s.codeRef)}>
                {sourceLabel(s, (id) => model.refLabel(id))}
              </button>
            ) : (
              sourceLabel(s, (id) => model.refLabel(id))
            )}
          </div>
        </div>
      ))}
      {ev.reasoning ? <p className={styles.reasoning}>{ev.reasoning}</p> : null}
    </aside>
  );
}
