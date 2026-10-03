import type { ResolvedRef } from "@himyc/schema";
import type { CSSProperties } from "react";
import type { DisplayLine, StoryModel } from "../data/model";
import styles from "./CodeExcerpt.module.css";
import { type Tok, useTokens } from "./highlight";

export interface ExcerptProps {
  model: StoryModel;
  resolved: ResolvedRef;
  annotations?: { at: string; text: string }[];
  /** Dim lines that aren't emphasized (when the ref has emphasis). */
  dimUnrelated?: boolean;
  /** Hovered/focused from the prose. */
  active?: boolean;
  caption?: string;
  onOpenDiff?: () => void;
  compact?: boolean;
}

/** Code as an exhibit (Epic 08/11): focused, quiet, with the change marked. */
export function CodeExcerpt({
  model,
  resolved,
  annotations = [],
  dimUnrelated = true,
  active,
  caption,
  onOpenDiff,
  compact,
}: ExcerptProps) {
  const lines = model.linesOf(resolved);
  const lang = model.languageOf(resolved.ref.fileId.startsWith("X") ? "" : resolved.path) || "text";
  const language = resolved.isContext ? guessLang(resolved.path) : lang;
  const tokens = useTokens(
    lines.map((l) => l.text),
    language,
  );
  const emphasis = new Set(resolved.emphasisLineIds);
  const notes = new Map(
    annotations.filter((a) => lines.some((l) => l.id === a.at)).map((a) => [a.at, a.text]),
  );
  const side = resolved.isContext ? "unchanged" : resolved.side === "old" ? "before" : "after";
  const dir = resolved.path.includes("/")
    ? resolved.path.slice(0, resolved.path.lastIndexOf("/") + 1)
    : "";
  const base = resolved.path.slice(dir.length);

  return (
    <figure
      className={styles.exhibit}
      aria-label={`${resolved.path}, lines ${resolved.startLine} to ${resolved.endLine} (${side})`}
      data-active={active || undefined}
      data-side={side}
      data-compact={compact || undefined}
    >
      <figcaption className={styles.head}>
        <span className={styles.path}>
          <span className={styles.dir}>{dir}</span>
          <span className={styles.base}>{base}</span>
        </span>
        <span className={styles.meta}>
          <span className={styles.side}>{side}</span>
          {resolved.ref.label ? <span className={styles.label}>{resolved.ref.label}</span> : null}
          {onOpenDiff && !resolved.isContext ? (
            <button
              type="button"
              className={styles.diffLink}
              onClick={onOpenDiff}
              title="Open in Diff mode"
            >
              diff ↗
            </button>
          ) : null}
        </span>
      </figcaption>
      <div className={styles.scroller}>
        <div className={styles.code}>
          {lines.map((l, i) => (
            <Line
              key={l.id}
              line={l}
              tokens={tokens?.[i]}
              emphasized={emphasis.has(l.id)}
              dim={dimUnrelated && emphasis.size > 0 && !emphasis.has(l.id)}
              note={notes.get(l.id)}
            />
          ))}
        </div>
      </div>
      {caption ? <p className={styles.caption}>{caption}</p> : null}
    </figure>
  );
}

function Line({
  line,
  tokens,
  emphasized,
  dim,
  note,
}: {
  line: DisplayLine;
  tokens: Tok[] | undefined;
  emphasized: boolean;
  dim: boolean;
  note: string | undefined;
}) {
  return (
    <div
      className={styles.line}
      data-kind={line.kind}
      data-emphasis={emphasized || undefined}
      data-dim={dim || undefined}
      data-note={note ? true : undefined}
    >
      <span className={styles.no} aria-hidden>
        {line.no || ""}
      </span>
      <span className={styles.bar} aria-hidden />
      <span className={styles.text}>
        {tokens ? tokens.map((t, i) => <TokSpan key={i} t={t} />) : line.text || " "}
        {line.text === "" ? " " : null}
      </span>
      {note ? (
        <span className={styles.note} role="note">
          {note}
        </span>
      ) : null}
    </div>
  );
}

function TokSpan({ t }: { t: Tok }) {
  const style = { "--tl": t.light, "--td": t.dark } as CSSProperties;
  return (
    <span
      className={styles.tok}
      style={style}
      data-b={t.bold || undefined}
      data-i={t.italic || undefined}
    >
      {t.content}
    </span>
  );
}

function guessLang(path: string): string {
  const ext = path.split(".").pop() ?? "";
  return (
    (
      {
        ts: "typescript",
        tsx: "tsx",
        js: "javascript",
        py: "python",
        go: "go",
        rs: "rust",
        sql: "sql",
        json: "json",
        md: "markdown",
        yaml: "yaml",
        yml: "yaml",
      } as Record<string, string>
    )[ext] ?? "text"
  );
}
