import type { ChangeUnit, Hunk } from "@himyc/schema";
import { type CSSProperties, useMemo, useState } from "react";
import { type Tok, useTokens } from "../code/highlight";
import type { StoryModel } from "../data/model";
import styles from "./DiffFile.module.css";

export interface DiffFileProps {
  model: StoryModel;
  fileId: string;
  /** Only show hunks of these units (Other-changes rows). */
  unitIds?: string[];
  collapsedByDefault?: boolean;
  compact?: boolean;
  highlightLines?: Set<string>;
  onConcept?: (conceptId: string) => void;
}

/** Familiar, GitHub-like unified diff for one file — connected to the story (Epic 11). */
export function DiffFile({
  model,
  fileId,
  unitIds,
  collapsedByDefault,
  compact,
  highlightLines,
  onConcept,
}: DiffFileProps) {
  const file = model.bundle.inventory.files.find((f) => f.id === fileId)!;
  const role = model.fileRole(fileId);
  const units = model.bundle.inventory.units.filter(
    (u) => u.fileId === fileId && (!unitIds || unitIds.includes(u.id)),
  );
  const hunkIds = new Set(units.flatMap((u) => u.hunkIds));
  const hunks = model.bundle.inventory.hunks.filter(
    (h) => h.fileId === fileId && hunkIds.has(h.id),
  );
  const [open, setOpen] = useState(!collapsedByDefault);
  const reason = units
    .flatMap((u) => u.signals)
    .find((s) =>
      ["lockfile", "generated", "vendored", "minified", "binary", "snapshot"].includes(s.signal),
    )?.reason;
  const group = role.groupIds[0]
    ? model.story.otherChanges.find((g) => g.id === role.groupIds[0])
    : undefined;

  return (
    <section
      className={styles.file}
      id={`file-${fileId}`}
      data-tier={role.tier}
      data-compact={compact || undefined}
    >
      <header className={styles.head}>
        <button
          type="button"
          className={styles.toggle}
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          <span className={styles.chev} aria-hidden>
            {open ? "▾" : "▸"}
          </span>
          <span className={styles.path}>
            {file.oldPath ? <span className={styles.old}>{file.oldPath} → </span> : null}
            {file.path}
          </span>
        </button>
        <span className={styles.meta}>
          <span className={styles.status}>{file.status === "modified" ? "" : file.status}</span>
          <span className={styles.add}>+{file.additions}</span>
          <span className={styles.del}>−{file.deletions}</span>
          <span className={styles.role}>
            {role.tier === "other"
              ? `other · ${group?.category ?? "change"}`
              : role.conceptIds
                  .map((c) => model.chapterOfConcept(c)?.numeral)
                  .filter(Boolean)
                  .join(" · ") || role.tier}
          </span>
        </span>
      </header>
      {!open ? (
        reason || group ? (
          <p className={styles.collapsedNote}>{reason ?? group?.reason}</p>
        ) : null
      ) : file.isBinary ? (
        <p className={styles.collapsedNote}>Binary file changed.</p>
      ) : hunks.length === 0 ? (
        <p className={styles.collapsedNote}>
          {file.status === "renamed" ? "Renamed without changes." : "No textual changes."}
        </p>
      ) : (
        <div className={styles.scroller}>
          <div className={styles.table}>
            {hunks.map((h) => (
              <HunkView
                key={h.id}
                model={model}
                hunk={h}
                language={file.language ?? "text"}
                units={units}
                {...(highlightLines ? { highlightLines } : {})}
                {...(onConcept ? { onConcept } : {})}
              />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

function HunkView({
  model,
  hunk,
  language,
  units,
  highlightLines,
  onConcept,
}: {
  model: StoryModel;
  hunk: Hunk;
  language: string;
  units: ChangeUnit[];
  highlightLines?: Set<string>;
  onConcept?: (c: string) => void;
}) {
  const tokens = useTokens(
    hunk.lines.map((l) => l.text),
    language,
  );
  // first changed line of each unit carries the "part of …" label
  const unitStart = useMemo(() => {
    const m = new Map<string, ChangeUnit>();
    for (const u of units) if (u.lineIds[0] && u.hunkIds.includes(hunk.id)) m.set(u.lineIds[0], u);
    return m;
  }, [units, hunk.id]);
  const lineUnit = useMemo(() => {
    const m = new Map<string, string>();
    for (const u of units) for (const l of u.lineIds) m.set(l, u.id);
    return m;
  }, [units]);

  return (
    <>
      <div className={styles.hunkHead}>
        <span className={styles.hunkRange}>
          @@ −{hunk.oldStart},{hunk.oldLines} +{hunk.newStart},{hunk.newLines} @@
        </span>
        <span className={styles.hunkSection}>{hunk.header.replace(/^@@[^@]*@@\s?/, "")}</span>
      </div>
      {hunk.lines.map((l, i) => {
        const uid = lineUnit.get(l.id);
        const info = uid ? model.unitTier(uid) : undefined;
        const starts = unitStart.get(l.id);
        const startInfo = starts ? model.unitTier(starts.id) : undefined;
        return (
          <div
            key={l.id}
            id={`L-${l.id}`}
            className={styles.line}
            data-kind={l.kind}
            data-tier={info?.tier}
            data-hl={highlightLines?.has(l.id) || undefined}
          >
            <span className={styles.no}>{l.oldNo ?? ""}</span>
            <span className={styles.no}>{l.newNo ?? ""}</span>
            <span
              className={styles.gutter}
              title={
                info?.conceptId
                  ? `Part of ${model.conceptLabel(info.conceptId)}`
                  : info
                    ? "Not part of the main story"
                    : undefined
              }
            />
            <span className={styles.sign}>
              {l.kind === "add" ? "+" : l.kind === "del" ? "−" : " "}
            </span>
            <span className={styles.text}>
              {tokens?.[i] ? tokens[i]!.map((t, j) => <TokSpan key={j} t={t} />) : l.text || " "}
            </span>
            {starts && startInfo ? (
              startInfo.conceptId ? (
                <button
                  type="button"
                  className={styles.partOf}
                  onClick={() => onConcept?.(startInfo.conceptId!)}
                >
                  {startInfo.tier === "supporting" ? "supports " : ""}
                  {model.conceptLabel(startInfo.conceptId)} ↗
                </button>
              ) : (
                <span className={styles.partOfOther}>not in the story</span>
              )
            ) : null}
          </div>
        );
      })}
    </>
  );
}

function TokSpan({ t }: { t: Tok }) {
  return (
    <span
      className={styles.tok}
      style={{ "--tl": t.light, "--td": t.dark } as CSSProperties}
      data-b={t.bold || undefined}
      data-i={t.italic || undefined}
    >
      {t.content}
    </span>
  );
}
