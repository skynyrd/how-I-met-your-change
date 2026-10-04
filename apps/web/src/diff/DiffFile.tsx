import type { ChangeUnit, Hunk } from "@himyc/schema";
import {
  type CSSProperties,
  Fragment,
  memo,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { type Tok, useTokens } from "../code/highlight";
import { TokSpan } from "../code/Tok";
import type { StoryModel } from "../data/model";
import { breakOffsets, dedent, indentWidth } from "../story/codeLayout";
import styles from "./DiffFile.module.css";
import { whenNear } from "./near";

export interface DiffFileProps {
  model: StoryModel;
  fileId: string;
  /** Only show hunks of these units (Other-changes rows). */
  unitIds?: string[];
  collapsedByDefault?: boolean;
  compact?: boolean;
  highlightLines?: Set<string>;
  onConcept?: (conceptId: string) => void;
  /** Long lines wrap under their own indent instead of scrolling sideways. */
  wrap?: boolean;
  /** The file a link points at: open, rendered and highlighted in full at once. */
  targeted?: boolean;
  /**
   * Wrapped lines longer than this many columns offer break points (`<wbr>`):
   * at most 60, fewer when the code column is narrower (`ColumnProbe`).
   */
  breakAfter?: number;
}

/** Rough heights (px) for a file not rendered yet (`contain-intrinsic-size`). */
const LINE_PX = 21;
const HUNK_HEAD_PX = 22;
const HEAD_PX = 40;

/** Familiar, GitHub-like unified diff for one file — connected to the story (Epic 11). */
export function DiffFile({
  model,
  fileId,
  unitIds,
  collapsedByDefault,
  compact,
  highlightLines,
  onConcept,
  wrap,
  targeted,
  breakAfter = WRAP_HINT_COLS,
}: DiffFileProps) {
  const file = model.bundle.inventory.files.find((f) => f.id === fileId)!;
  const role = model.fileRole(fileId);
  const units = useMemo(
    () =>
      model.bundle.inventory.units.filter(
        (u) => u.fileId === fileId && (!unitIds || unitIds.includes(u.id)),
      ),
    [model, fileId, unitIds],
  );
  const hunks = useMemo(() => {
    const ids = new Set(units.flatMap((u) => u.hunkIds));
    return model.bundle.inventory.hunks.filter((h) => h.fileId === fileId && ids.has(h.id));
  }, [model, fileId, units]);
  const [open, setOpen] = useState(!collapsedByDefault);
  // a link to this file opens it, even when it starts collapsed
  useEffect(() => {
    if (targeted) setOpen(true);
  }, [targeted]);
  const reason = units
    .flatMap((u) => u.signals)
    .find((s) =>
      ["lockfile", "generated", "vendored", "minified", "binary", "snapshot"].includes(s.signal),
    )?.reason;
  const group = role.groupIds[0]
    ? model.story.otherChanges.find((g) => g.id === role.groupIds[0])
    : undefined;
  const lines = hunks.reduce((n, h) => n + h.lines.length, 0);
  const estimate = HEAD_PX + (open ? hunks.length * HUNK_HEAD_PX + lines * LINE_PX : 24);

  return (
    <section
      className={styles.file}
      id={`file-${fileId}`}
      data-tier={role.tier}
      data-compact={compact || undefined}
      data-wrap={wrap || undefined}
      data-target={targeted || undefined}
      style={compact ? undefined : { containIntrinsicSize: `auto ${estimate}px` }}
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
            {file.oldPath ? (
              <span className={styles.old}>
                <PathText path={file.oldPath} /> →{" "}
              </span>
            ) : null}
            <span className={styles.dir}>
              <PathText path={file.path.slice(0, file.path.lastIndexOf("/") + 1)} />
            </span>
            {file.path.slice(file.path.lastIndexOf("/") + 1)}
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
                wrap={!!wrap}
                breakAfter={breakAfter}
                eager={!!targeted || !!compact}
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

/**
 * How many columns of code fit on one row of a wrapped line: an invisible
 * line laid out with the files' own styles (so it follows the window, the
 * phone layout and the code font), measured whenever it changes size. Put
 * it at the top of the files' container (`position: relative`).
 */
export function ColumnProbe({ onColumns }: { onColumns: (cols: number) => void }) {
  const cell = useRef<HTMLSpanElement>(null);
  const zeros = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const c = cell.current;
    const z = zeros.current;
    if (!c || !z || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const ch = z.getBoundingClientRect().width / PROBE.length;
      const room = c.clientWidth - Number.parseFloat(getComputedStyle(c).paddingRight);
      if (ch > 0 && room > 0) onColumns(Math.floor(room / ch));
    };
    // the cell follows the window; the zeros, the code font arriving
    const ro = new ResizeObserver(measure);
    ro.observe(c);
    ro.observe(z);
    return () => ro.disconnect();
  }, [onColumns]);
  return (
    <div className={`${styles.file} ${styles.probe}`} data-wrap aria-hidden>
      <div className={styles.line}>
        <span className={styles.no} />
        <span className={styles.no} />
        <span className={styles.gutter} />
        <span className={styles.sign} />
        <span className={styles.text} ref={cell}>
          <span ref={zeros}>{PROBE}</span>
        </span>
        <span className={styles.partCol} />
      </div>
    </div>
  );
}

const PROBE = "0000000000";

/** A path that wraps after its slashes rather than inside a name. */
function PathText({ path }: { path: string }) {
  const parts = path.split("/");
  return parts.map((part, i) =>
    i < parts.length - 1 ? (
      <Fragment key={i}>
        {part}/<wbr />
      </Fragment>
    ) : (
      part
    ),
  );
}

const PLAIN: string[] = [];

/**
 * One hunk. Its code is highlighted once it comes near the viewport (plain
 * text until then), or at once when `eager`.
 */
const HunkView = memo(function HunkView({
  model,
  hunk,
  language,
  units,
  wrap,
  breakAfter,
  eager,
  highlightLines,
  onConcept,
}: {
  model: StoryModel;
  hunk: Hunk;
  language: string;
  units: ChangeUnit[];
  wrap: boolean;
  breakAfter: number;
  eager: boolean;
  highlightLines?: Set<string>;
  onConcept?: (c: string) => void;
}) {
  const head = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(eager);
  useEffect(() => {
    if (eager) setNear(true);
    if (eager || near || !head.current) return;
    return whenNear(head.current, () => setNear(true));
  }, [eager, near]);
  // wrapped, the indentation every line of the hunk shares goes (Kotlin
  // services nest 12–16 columns deep): the code gets the width
  const shown = useMemo(() => {
    const texts = hunk.lines.map((l) => l.text);
    return wrap ? dedent(texts) : { lines: texts, removed: 0 };
  }, [hunk, wrap]);
  const tokens = useTokens(near ? shown.lines : PLAIN, near ? language : "text");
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
      <div className={styles.hunkHead} ref={head}>
        <span className={styles.hunkRange}>
          @@ −{hunk.oldStart},{hunk.oldLines} +{hunk.newStart},{hunk.newLines} @@
        </span>
        <span className={styles.hunkSection}>{hunk.header.replace(/^@@[^@]*@@\s?/, "")}</span>
        {shown.removed > 0 ? (
          <span
            className={styles.dedent}
            title={`The ${shown.removed} columns of indentation every line here shares are hidden while lines wrap`}
          >
            indent −{shown.removed}
          </span>
        ) : null}
        <span className={styles.partCol} aria-hidden />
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
            <Code text={shown.lines[i]!} tokens={tokens?.[i]} wrap={wrap} breakAfter={breakAfter} />
            <span className={styles.partCol}>
              {starts && startInfo ? (
                startInfo.conceptId ? (
                  <button
                    type="button"
                    className={styles.partOf}
                    title={`Read it in the story: ${model.conceptLabel(startInfo.conceptId)}`}
                    onClick={() => onConcept?.(startInfo.conceptId!)}
                  >
                    {startInfo.tier === "supporting" ? "supports " : ""}
                    {model.conceptLabel(startInfo.conceptId)} ↗
                  </button>
                ) : (
                  <span className={styles.partOfOther}>not in the story</span>
                )
              ) : null}
            </span>
          </div>
        );
      })}
    </>
  );
});

/** Wrapped lines longer than this offer break points (`<wbr>`), at most. */
export const WRAP_HINT_COLS = 60;

/**
 * One line of code. Wrapped, it hangs under its own indentation (shown at
 * half width on narrow screens, see the CSS) and long lines prefer to
 * break at member accesses, brackets and commas.
 *
 * The indentation itself is drawn by `text-indent`, not by its spaces: a
 * break after leading spaces (or after an inline box) is a wrap opportunity,
 * so a line whose first name did not fit beside its indentation would leave
 * the indentation alone on an empty first row. The spaces stay in the text,
 * hidden, so copied code keeps them.
 */
function Code({
  text,
  tokens,
  wrap,
  breakAfter,
}: {
  text: string;
  tokens: Tok[] | undefined;
  wrap: boolean;
  breakAfter: number;
}) {
  if (text === "") return <span className={styles.text}> </span>;
  const toks = tokens && tokens.map((t) => t.content).join("") === text ? tokens : undefined;
  if (!wrap)
    return (
      <span className={styles.text}>
        {toks ? toks.map((t, j) => <TokSpan key={j} t={t} />) : text}
      </span>
    );
  const lead = /^[ \t]*/.exec(text)![0];
  const body = text.slice(lead.length);
  const bodyToks = toks && lead ? dropLead(toks, lead.length) : toks;
  const style = { "--cols": String(indentWidth(text)) } as CSSProperties;
  return (
    <span className={styles.text} style={style}>
      {lead ? <span className={styles.lead}>{lead}</span> : null}
      {text.length > breakAfter
        ? withBreaks(
            body,
            bodyToks,
            breakOffsets(text).map((o) => o - lead.length),
          )
        : bodyToks
          ? bodyToks.map((t, j) => <TokSpan key={j} t={t} />)
          : body}
    </span>
  );
}

/** The tokens without their first `n` characters (the line's indentation). */
function dropLead(tokens: Tok[], n: number): Tok[] {
  const out: Tok[] = [];
  let skip = n;
  for (const t of tokens) {
    if (skip >= t.content.length) {
      skip -= t.content.length;
      continue;
    }
    out.push(skip ? { ...t, content: t.content.slice(skip) } : t);
    skip = 0;
  }
  return out;
}

/** The line's tokens (or its text) with `<wbr>` at the given offsets. */
function withBreaks(text: string, tokens: Tok[] | undefined, breaks: number[]): ReactNode[] {
  const pieces: Tok[] = tokens ?? [{ content: text, cls: "fg" }];
  const out: ReactNode[] = [];
  let start = 0;
  let b = 0;
  for (const t of pieces) {
    const end = start + t.content.length;
    let from = start;
    while (b < breaks.length && breaks[b]! < end) {
      const at = breaks[b++]!;
      if (at <= 0) continue;
      if (at > from)
        out.push(<TokSpan key={`t${from}`} t={{ ...t, content: text.slice(from, at) }} />);
      out.push(<wbr key={`w${at}`} />);
      from = Math.max(from, at);
    }
    if (from < end)
      out.push(
        <TokSpan
          key={`t${from}`}
          t={from === start ? t : { ...t, content: text.slice(from, end) }}
        />,
      );
    start = end;
  }
  return out;
}
