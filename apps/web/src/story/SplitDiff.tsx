import {
  type CSSProperties,
  Fragment,
  memo,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
} from "react";
import { type Tok, useTokens } from "../code/highlight";
import { TokSpan } from "../code/Tok";
import { RichText } from "../richtext/RichText";
import { breakOffsets, dedent, indentWidth } from "./codeLayout";
import styles from "./SplitDiff.module.css";
import type { DiffBlock, Line, Note } from "./walkthrough";

export type DiffView = "split" | "unified";

/**
 * One git-diff block: before | after side by side, or unified. The block's
 * shared indentation is stripped, wrapped lines hang under their own indent,
 * and notes sit on their lines as numbered markers; the active one opens as
 * a callout row right under its line, pushing the code below it down.
 *
 * Memoized: a step can hold hundreds of blocks, and moving between notes
 * should only re-render the blocks it touches. The parent passes `active`
 * and `focusToken` only to the block holding the active note, and stable
 * callbacks.
 */
export const SplitDiff = memo(function SplitDiff({
  block,
  notes,
  active,
  total,
  view,
  onSelect,
  onOpenDiff,
  focusToken,
  onAsk,
  highlight,
}: {
  block: DiffBlock;
  notes: Note[];
  active: number | null;
  total: number;
  view: DiffView;
  /** Changes when the reader moves to another note: bring it into view. */
  focusToken: number;
  /** Ask a question about this note (only when questions are available). */
  onAsk?: (note: Note) => void;
  onSelect: (n: number | null) => void;
  /** Open the Diff view at this block's file. */
  onOpenDiff?: (fileId: string) => void;
  /** Lines a reference in the text points at (hovered or followed). */
  highlight?: { lineIds: Set<string>; reveal: number } | null;
}) {
  // the block's shared indentation goes; tokens are computed on what is shown
  const layout = useMemo(() => {
    const d = dedent(block.lines.map((l) => l.text));
    const text = new Map(block.lines.map((l, i) => [l.id, d.lines[i]!]));
    const oldIds = block.lines.filter((l) => l.kind !== "add").map((l) => l.id);
    const newIds = block.lines.filter((l) => l.kind !== "del").map((l) => l.id);
    return { text, removed: d.removed, oldIds, newIds };
  }, [block]);
  const { text, removed } = layout;
  const lang = block.language || "text";
  const oldToks = useTokens(
    layout.oldIds.map((id) => text.get(id)!),
    lang,
  );
  const newToks = useTokens(
    layout.newIds.map((id) => text.get(id)!),
    lang,
  );
  const toks = useMemo(() => {
    const m = new Map<string, { old?: Tok[]; new?: Tok[] }>();
    for (const [i, id] of layout.oldIds.entries()) m.set(id, { old: oldToks?.[i] });
    for (const [i, id] of layout.newIds.entries()) m.set(id, { ...m.get(id), new: newToks?.[i] });
    return m;
  }, [layout, oldToks, newToks]);
  const tokensOf = (id: string, side: "old" | "new") => toks.get(id)?.[side];

  const byLine = new Map(notes.map((n) => [n.lineId, n]));
  const activeNote = notes.find((n) => n.n === active);
  const root = useRef<HTMLElement>(null);

  // moving to a note brings its line (and the callout under it) into view
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the reader moves
  useEffect(() => {
    if (!focusToken || !activeNote) return;
    const el = root.current?.querySelector<HTMLElement>("[data-active-line]");
    if (el) reveal(el);
  }, [focusToken]);
  // following a reference in the text brings its lines into view
  const follow = highlight?.reveal ?? 0;
  useEffect(() => {
    if (!follow) return;
    const el = root.current?.querySelector<HTMLElement>("[data-hl]");
    if (el) reveal(el);
  }, [follow]);

  const digits = String(
    Math.max(0, ...block.lines.map((l) => Math.max(l.oldNo ?? 0, l.newNo ?? 0))),
  ).length;
  const unified = view === "unified" || block.context;
  const dir = block.path.includes("/") ? block.path.slice(0, block.path.lastIndexOf("/") + 1) : "";
  const hl = (id: string | undefined) => (id && highlight?.lineIds.has(id)) || undefined;

  const callout = (note: Note) => (
    <Callout
      note={note}
      total={total}
      onSelect={onSelect}
      {...(onAsk ? { onAsk: () => onAsk(note) } : {})}
    />
  );

  return (
    <figure
      ref={root}
      className={styles.block}
      data-context={block.context || undefined}
      data-view={unified ? "unified" : "split"}
      aria-label={`${block.path}${block.context ? " (unchanged)" : ""}`}
      style={{ "--digits": `${Math.max(2, digits)}ch` } as CSSProperties}
    >
      <div className={styles.head}>
        <figcaption className={styles.caption}>
          <span className={styles.path}>
            <span className={styles.dir}>{dir}</span>
            {block.path.slice(dir.length)}
          </span>
          <span className={styles.hunk}>{block.header}</span>
          {removed > 0 ? (
            <span
              className={styles.dedent}
              title={`The ${removed} columns of indentation every line here shares are hidden`}
            >
              indent −{removed}
            </span>
          ) : null}
          {onOpenDiff && !block.context ? (
            <button
              type="button"
              className={styles.diffLink}
              onClick={() => onOpenDiff(block.fileId)}
            >
              diff ↗
            </button>
          ) : null}
        </figcaption>
        {unified ? null : (
          <div className={styles.sides} aria-hidden>
            <span>Before</span>
            <span>After</span>
          </div>
        )}
      </div>
      <div className={styles.grid}>
        {unified
          ? block.lines.map((l) => {
              const note = byLine.get(l.id);
              const isActive = !!note && note.n === active;
              return (
                <Fragment key={l.id}>
                  <UnifiedLine
                    line={l}
                    text={text.get(l.id)!}
                    tokens={tokensOf(l.id, l.kind === "del" ? "old" : "new")}
                    context={block.context}
                    emphasis={block.emphasis.has(l.id)}
                    note={note}
                    active={isActive}
                    highlighted={hl(l.id)}
                    onSelect={onSelect}
                  />
                  {isActive && note ? (
                    <div className={styles.calloutRow} data-callout-row data-span="all">
                      {callout(note)}
                    </div>
                  ) : null}
                </Fragment>
              );
            })
          : block.rows.map((row, i) => {
              const noteL = row.left ? byLine.get(row.left.id) : undefined;
              const noteR = row.right ? byLine.get(row.right.id) : undefined;
              const open = [noteR, noteL].find((n) => n && n.n === active);
              return (
                <Fragment key={(row.left?.id ?? "") + (row.right?.id ?? "") + i}>
                  <div className={styles.row} data-row>
                    {(["old", "new"] as const).map((side) => {
                      const cell = side === "old" ? row.left : row.right;
                      // an unchanged line is on both sides: its marker sits on the after side
                      const note = side === "new" ? noteR : noteL !== noteR ? noteL : undefined;
                      if (!cell) return <div key={side} className={styles.side} data-empty />;
                      return (
                        <Side
                          key={side}
                          id={cell.id}
                          no={cell.no}
                          kind={cell.kind}
                          text={text.get(cell.id) ?? cell.text}
                          tokens={tokensOf(cell.id, side)}
                          emphasis={block.emphasis.has(cell.id)}
                          note={note}
                          active={!!note && note === open}
                          highlighted={hl(cell.id)}
                          onSelect={onSelect}
                        />
                      );
                    })}
                  </div>
                  {open ? (
                    <div
                      className={styles.calloutRow}
                      data-callout-row
                      data-span={open === noteR ? "after" : "before"}
                    >
                      {callout(open)}
                    </div>
                  ) : null}
                </Fragment>
              );
            })}
      </div>
    </figure>
  );
});

/**
 * Scrolls the pane holding `el` (or the page, when the page scrolls) to show
 * it: about a quarter down, clear of the headers that stay stuck at the top
 * of the pane (its own head and the block's file header), with the open note
 * under the line in view too when it fits. `ifNeeded`: only when the line or
 * its note is not fully in view (and never the page).
 */
export function reveal(el: HTMLElement, { ifNeeded = false, smooth: animate = true } = {}) {
  const smooth = animate && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  const pane = el.closest<HTMLElement>("[data-pane]");
  if (
    pane &&
    pane.scrollHeight > pane.clientHeight + 1 &&
    getComputedStyle(pane).overflowY !== "visible"
  ) {
    const origin = pane.getBoundingClientRect().top - pane.scrollTop;
    const y = (n: Element) => n.getBoundingClientRect().top - origin;
    const stuck =
      (pane.querySelector<HTMLElement>("[data-pane-head]")?.offsetHeight ?? 0) +
      ((el.closest("figure")?.firstElementChild as HTMLElement | null)?.offsetHeight ?? 0);
    const row = el.closest("[data-row]") ?? el;
    const next = row.nextElementSibling;
    const last = next?.hasAttribute("data-callout-row") ? next : el;
    const top = y(el);
    const bottom = y(last) + last.getBoundingClientRect().height;
    const seen = top >= pane.scrollTop + stuck && bottom <= pane.scrollTop + pane.clientHeight;
    if (ifNeeded && seen) return;
    let target = top - Math.max(stuck + 32, pane.clientHeight * 0.28);
    target = Math.max(target, bottom - pane.clientHeight + 16); // the open note fits
    target = Math.min(target, top - stuck - 8); // the line itself is never under the headers
    pane.scrollTo({ top: Math.max(0, target), behavior: smooth ? "smooth" : "auto" });
  } else if (!ifNeeded)
    el.scrollIntoView({ block: "center", behavior: smooth ? "smooth" : "auto" });
}

/** Which callout button moved the walkthrough: the next callout focuses it. */
let handoff: "prev" | "next" | null = null;

function Callout({
  note,
  total,
  onSelect,
  onAsk,
}: {
  note: Note;
  total: number;
  onSelect: (n: number | null) => void;
  onAsk?: () => void;
}) {
  const summary = note.source === "summary";
  const nav = useRef<HTMLSpanElement>(null);
  // walking with the callout's own buttons keeps the keyboard focus on them
  useEffect(() => {
    if (!handoff) return;
    const buttons = [...(nav.current?.querySelectorAll("button") ?? [])];
    const target = buttons.find((b) => b.dataset.nav === handoff && !b.disabled) ?? buttons.at(-1);
    handoff = null;
    target?.focus({ preventScroll: true });
  }, []);
  const walk = (to: "prev" | "next") => {
    handoff = to;
    onSelect(note.n + (to === "next" ? 1 : -1));
  };
  return (
    <div
      className={styles.callout}
      data-source={note.source}
      role="note"
      aria-label={`Note ${note.n} of ${total}`}
    >
      <div className={styles.calloutHead}>
        <span className={styles.calloutNum} data-source={note.source}>
          {note.n}
        </span>
        <span className={styles.calloutCount}>of {total}</span>
        {summary ? <span className={styles.calloutKind}>Summary of this change</span> : null}
        <span className={styles.calloutNav} ref={nav}>
          <button
            type="button"
            data-nav="prev"
            onClick={() => walk("prev")}
            disabled={note.n <= 1}
            aria-label="Previous note"
          >
            ↑ Previous
          </button>
          <button
            type="button"
            data-nav="next"
            onClick={() => walk("next")}
            disabled={note.n >= total}
            aria-label="Next note"
          >
            Next ↓
          </button>
          <button
            type="button"
            className={styles.calloutClose}
            onClick={() => onSelect(null)}
            aria-label="Close note"
          >
            ×
          </button>
        </span>
      </div>
      <RichText text={note.text} className={styles.calloutText} />
      {onAsk ? (
        <button type="button" className={styles.calloutAsk} onClick={onAsk}>
          Ask about this note →
        </button>
      ) : null}
    </div>
  );
}

interface LineProps {
  text: string;
  tokens: Tok[] | undefined;
  emphasis: boolean;
  note: Note | undefined;
  active: boolean;
  highlighted: true | undefined;
  onSelect: (n: number | null) => void;
}

function Side({
  id,
  no,
  kind,
  ...p
}: LineProps & { id: string; no: number | undefined; kind: Line["kind"] }) {
  return (
    <div
      className={styles.side}
      data-line={id}
      data-kind={kind}
      data-emphasis={p.emphasis || undefined}
      data-active-line={p.active || undefined}
      data-hl={p.highlighted}
    >
      <span className={styles.no}>{no ?? ""}</span>
      <Marker kind={kind} {...p} />
      <Code text={p.text} tokens={p.tokens} />
    </div>
  );
}

function UnifiedLine({ line, context, ...p }: LineProps & { line: Line; context: boolean }) {
  return (
    <div
      className={styles.uline}
      data-line={line.id}
      data-kind={line.kind}
      data-context={context || undefined}
      data-emphasis={p.emphasis || undefined}
      data-active-line={p.active || undefined}
      data-hl={p.highlighted}
    >
      {context ? null : <span className={styles.no}>{line.oldNo ?? ""}</span>}
      <span className={styles.no}>{line.newNo ?? ""}</span>
      <Marker kind={line.kind} {...p} />
      <Code text={p.text} tokens={p.tokens} />
    </div>
  );
}

function Marker({
  kind,
  note,
  active,
  onSelect,
}: Pick<LineProps, "note" | "active" | "onSelect"> & { kind: Line["kind"] }) {
  return (
    <span className={styles.marker}>
      {note ? (
        <button
          type="button"
          className={styles.dot}
          data-source={note.source}
          aria-pressed={active}
          aria-label={`Note ${note.n}`}
          title={note.source === "summary" ? "Summary of this change" : undefined}
          onClick={() => onSelect(active ? null : note.n)}
        >
          {note.n}
        </button>
      ) : kind === "add" ? (
        "+"
      ) : kind === "del" ? (
        "−"
      ) : (
        ""
      )}
    </span>
  );
}

/**
 * One line of code: its own indentation sets a hanging indent for wrapped
 * continuation lines, and member accesses, brackets and commas are offered
 * as break points before a name would be split.
 */
const Code = memo(function Code({ text, tokens }: { text: string; tokens: Tok[] | undefined }) {
  const indent = indentWidth(text);
  const style = { "--indent": `${indent}ch` } as CSSProperties;
  if (text === "") return <span className={styles.code}> </span>;
  return (
    <span className={styles.code} style={style}>
      {withBreaks(text, tokens)}
    </span>
  );
});

function withBreaks(text: string, tokens: Tok[] | undefined): ReactNode[] {
  const breaks = new Set(breakOffsets(text));
  const pieces: (Tok | { content: string; cls?: undefined })[] =
    tokens && tokens.map((t) => t.content).join("") === text ? tokens : [{ content: text }];
  const out: ReactNode[] = [];
  let s = 0;
  for (const t of pieces) {
    const e = s + t.content.length;
    let from = s;
    for (let i = s; i < e; i++) {
      if (!breaks.has(i)) continue;
      if (i > from) out.push(piece(t, text.slice(from, i), from));
      from = i;
      out.push(<wbr key={`w${i}`} />);
    }
    if (from < e) out.push(piece(t, text.slice(from, e), from));
    s = e;
  }
  return out;
}

function piece(t: Tok | { content: string; cls?: undefined }, content: string, key: number) {
  return t.cls ? (
    <TokSpan key={key} t={{ ...t, content }} />
  ) : (
    <Fragment key={key}>{content}</Fragment>
  );
}
