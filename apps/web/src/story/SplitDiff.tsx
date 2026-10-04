import { type CSSProperties, Fragment, useEffect, useRef } from "react";
import { type Tok, useTokens } from "../code/highlight";
import { RichText } from "../richtext/RichText";
import styles from "./SplitDiff.module.css";
import type { Cell, DiffBlock, Note } from "./walkthrough";

/**
 * One git-diff block, side by side: before on the left, after on the right.
 * Notes of the walkthrough sit on their lines as numbered markers; the active
 * one opens as a tooltip under its line (on the after side).
 */
export function SplitDiff({
  block,
  notes,
  active,
  total,
  onSelect,
  onOpenDiff,
  focusToken,
  onAsk,
}: {
  block: DiffBlock;
  notes: Note[];
  active: number | null;
  total: number;
  /** Changes when the reader moves to another note: bring it into view. */
  focusToken: number;
  /** Ask a question about this note (only when questions are available). */
  onAsk?: (note: Note) => void;
  onSelect: (n: number | null) => void;
  onOpenDiff?: () => void;
}) {
  const left = useTokens(
    block.rows.map((r) => r.left?.text ?? ""),
    block.language || "text",
  );
  const right = useTokens(
    block.rows.map((r) => r.right?.text ?? ""),
    block.language || "text",
  );
  const byLine = new Map(notes.map((n) => [n.lineId, n]));
  const activeRow = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the reader moves
  useEffect(() => {
    if (focusToken && active !== null && notes.some((n) => n.n === active))
      activeRow.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [focusToken]);

  const dir = block.path.includes("/") ? block.path.slice(0, block.path.lastIndexOf("/") + 1) : "";
  return (
    <figure
      className={styles.block}
      data-context={block.context || undefined}
      aria-label={`${block.path}${block.context ? " (unchanged)" : ""}`}
    >
      <figcaption className={styles.head}>
        <span className={styles.path}>
          <span className={styles.dir}>{dir}</span>
          {block.path.slice(dir.length)}
        </span>
        <span className={styles.hunk}>{block.header}</span>
        {onOpenDiff && !block.context ? (
          <button type="button" className={styles.diffLink} onClick={onOpenDiff}>
            diff ↗
          </button>
        ) : null}
      </figcaption>
      {block.context ? null : (
        <div className={styles.sides} aria-hidden>
          <span>Before</span>
          <span>After</span>
        </div>
      )}
      <div className={styles.scroller}>
        <div className={styles.grid} data-context={block.context || undefined}>
          {block.rows.map((row, i) => {
            const noteL = row.left ? byLine.get(row.left.id) : undefined;
            const noteR = row.right ? byLine.get(row.right.id) : undefined;
            const note = noteR ?? noteL;
            const isActive = note !== undefined && note.n === active;
            return (
              <Fragment key={(row.left?.id ?? "") + (row.right?.id ?? "") + i}>
                <div
                  className={styles.row}
                  data-active={isActive || undefined}
                  ref={isActive ? activeRow : undefined}
                >
                  {block.context ? null : (
                    <Side
                      cell={row.left}
                      tokens={left?.[i]}
                      emphasis={!!row.left && block.emphasis.has(row.left.id)}
                      note={noteL && !noteR ? noteL : undefined}
                      active={active}
                      onSelect={onSelect}
                    />
                  )}
                  <Side
                    cell={row.right}
                    tokens={right?.[i]}
                    emphasis={!!row.right && block.emphasis.has(row.right.id)}
                    note={noteR}
                    active={active}
                    onSelect={onSelect}
                  />
                </div>
                {isActive && note ? (
                  <div className={styles.tipRow}>
                    <div
                      className={styles.tip}
                      data-side={noteR || block.context ? "after" : "before"}
                      role="note"
                      aria-label={`Note ${note.n} of ${total}`}
                    >
                      <p className={styles.tipHead}>
                        <span className={styles.tipNum}>{note.n}</span>
                        <span className={styles.tipCount}>of {total}</span>
                        <button
                          type="button"
                          className={styles.tipClose}
                          onClick={() => onSelect(null)}
                          aria-label="Close note"
                        >
                          ×
                        </button>
                      </p>
                      <RichText text={note.text} className={styles.tipText} />
                      {onAsk ? (
                        <button type="button" className={styles.tipAsk} onClick={() => onAsk(note)}>
                          Ask about this note →
                        </button>
                      ) : null}
                    </div>
                  </div>
                ) : null}
              </Fragment>
            );
          })}
        </div>
      </div>
    </figure>
  );
}

function Side({
  cell,
  tokens,
  emphasis,
  note,
  active,
  onSelect,
}: {
  cell: Cell | undefined;
  tokens: Tok[] | undefined;
  emphasis: boolean;
  note: Note | undefined;
  active: number | null;
  onSelect: (n: number | null) => void;
}) {
  if (!cell) return <div className={styles.side} data-empty />;
  return (
    <div
      className={styles.side}
      data-kind={cell.kind}
      data-emphasis={emphasis || undefined}
      data-active={(note && note.n === active) || undefined}
    >
      <span className={styles.no}>{cell.no ?? ""}</span>
      <span className={styles.marker}>
        {note ? (
          <button
            type="button"
            className={styles.dot}
            aria-pressed={note.n === active}
            aria-label={`Note ${note.n}`}
            onClick={() => onSelect(note.n === active ? null : note.n)}
          >
            {note.n}
          </button>
        ) : cell.kind === "add" ? (
          "+"
        ) : cell.kind === "del" ? (
          "−"
        ) : (
          ""
        )}
      </span>
      <span className={styles.code}>
        {tokens
          ? tokens.map((t, i) => (
              <span
                key={i}
                style={{ "--tl": t.light, "--td": t.dark } as CSSProperties}
                className={styles.tok}
                data-b={t.bold || undefined}
                data-i={t.italic || undefined}
              >
                {t.content}
              </span>
            ))
          : cell.text}
        {cell.text === "" ? " " : null}
      </span>
    </div>
  );
}
