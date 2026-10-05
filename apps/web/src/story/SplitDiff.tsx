import { ActionIcon, Button, CloseButton, Tooltip } from "@mantine/core";
import {
  IconArrowUpRight,
  IconChevronDown,
  IconChevronUp,
  IconMessageQuestion,
} from "@tabler/icons-react";
import {
  type CSSProperties,
  Fragment,
  memo,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
} from "react";
import { type Tok, useTokens } from "../code/highlight";
import { TokSpan } from "../code/Tok";
import { dropLead, leadOf, withBreaks } from "../code/WrapText";
import { RichText } from "../richtext/RichText";
import { breakOffsets, dedent, indentWidth } from "./codeLayout";
import type { GroupPlace } from "./reader/groups";
import type { BlockLayout } from "./reader/layout";
import { reveal } from "./reader/scroll";
import styles from "./SplitDiff.module.css";
import type { DiffBlock, Line, Note } from "./walkthrough";

export { reveal };
export type DiffView = "split" | "unified";

/** Asking about a note, in place (only where questions can be asked). */
export interface NoteAsk {
  /** The note's answers and, once asked for, its question box. */
  render: (note: Note) => ReactNode;
  /** Opens the question box under the note (absent where nobody can ask). */
  onAsk?: (note: Note) => void;
  /** The note's box is open. */
  open: boolean;
}

export interface SplitDiffProps {
  block: DiffBlock;
  notes: Note[];
  active: number | null;
  total: number;
  layout: BlockLayout;
  /** Its place in a run of blocks of one file. */
  group: GroupPlace;
  /** Drawn (else a placeholder of about its size, until it comes near). */
  mounted: boolean;
  /** Laid out even off screen (it holds the open note or a followed reference). */
  force: boolean;
  /** Estimated height in px (placeholder and `contain-intrinsic-size`). */
  estimate: number;
  /** Changes when the reader moves to another note: bring it into view. */
  focusToken: number;
  onSelect: (n: number | null) => void;
  /** Closes the open note (× in its callout). */
  onClose: (n: number) => void;
  /** Open the Diff view at this block's file. */
  onOpenDiff?: (fileId: string) => void;
  /** Lines a reference in the text points at (hovered or followed). */
  highlight?: { lineIds: Set<string>; reveal: number } | null;
  ask?: NoteAsk | null;
  /** Reports the block's element (lazy mounting watches it). */
  observe?: (el: HTMLElement | null) => void;
}

/**
 * One git-diff block: before | after side by side, or unified. The block's
 * shared indentation is stripped, wrapped lines hang under their own indent,
 * and notes sit on their lines as numbered markers; the active one opens as
 * a callout row right under its line, pushing the code below it down.
 *
 * Memoized: a step can hold hundreds of blocks, and moving between notes
 * should only re-render the blocks it touches. The parent passes `active`,
 * `focusToken` and `ask` only to the block holding the active note, and
 * stable callbacks. A block far from view is a sized placeholder until it
 * comes near (no tokenizing, no lines).
 */
export const SplitDiff = memo(function SplitDiff(props: SplitDiffProps) {
  return props.mounted ? <Block {...props} /> : <Placeholder {...props} />;
});

/** A block far from view: its file's name and its size, nothing else (yet). */
function Placeholder({ block, group, layout, estimate, observe }: SplitDiffProps) {
  const name = block.path.slice(block.path.lastIndexOf("/") + 1);
  return (
    <figure
      ref={observe}
      className={styles.block}
      data-block={block.key}
      data-context={block.context || undefined}
      data-cont={group.first ? undefined : ""}
      data-more={group.more ? "" : undefined}
      data-placeholder=""
      data-view={layout.view}
      aria-label={`${block.path}${block.context ? " (unchanged)" : ""}`}
      style={{ "--est-h": `${Math.round(estimate)}px` } as CSSProperties}
    >
      <div className={styles.head} data-block-head data-cont={group.first ? undefined : ""}>
        <figcaption className={styles.caption}>
          <span className={group.first ? styles.path : styles.contPath}>
            {group.first ? block.path : name}
          </span>
        </figcaption>
      </div>
      <div
        className={styles.placeholder}
        style={{ height: Math.max(0, estimate - headPx(group.first, false)) }}
      />
    </figure>
  );
}

function Block(props: SplitDiffProps) {
  const { block, layout, group, force, estimate, observe } = props;
  const unified = layout.view === "unified";
  const summaryId = useId();
  const added = block.lines.filter((l) => l.kind === "add").length;
  const removed = block.lines.filter((l) => l.kind === "del").length;
  const first = block.lines.find((l) => l.newNo ?? l.oldNo)?.newNo;
  return (
    <figure
      ref={observe}
      className={styles.block}
      data-block={block.key}
      data-context={block.context || undefined}
      data-view={unified ? "unified" : "split"}
      data-one-side={layout.oneSide ?? undefined}
      data-cont={group.first ? undefined : ""}
      data-more={group.more ? "" : undefined}
      data-force={force || undefined}
      aria-label={`${block.path}${block.context ? " (unchanged)" : ""}`}
      aria-describedby={summaryId}
      style={
        {
          "--digits": `${layout.digits}ch`,
          "--est-h": `${Math.round(estimate)}px`,
        } as CSSProperties
      }
    >
      <Head
        block={block}
        reason={layout.reason}
        first={group.first}
        gap={group.gap}
        unified={unified}
        {...(props.onOpenDiff ? { onOpenDiff: props.onOpenDiff } : {})}
      />
      <p id={summaryId} className="visually-hidden">
        {block.context
          ? `Unchanged code${first ? ` from line ${first}` : ""}`
          : `${added} added, ${removed} removed${unified ? "" : ", before and after side by side"}`}
        {props.notes.length
          ? `; note${props.notes.length === 1 ? "" : "s"} ${props.notes.map((n) => n.n).join(", ")}`
          : ""}
      </p>
      <Body
        block={block}
        notes={props.notes}
        active={props.active}
        total={props.total}
        oneSide={layout.oneSide}
        focusToken={props.focusToken}
        onSelect={props.onSelect}
        onClose={props.onClose}
        highlight={props.highlight ?? null}
        ask={props.ask ?? null}
        unified={unified}
        breakAfter={layout.breakAfter}
      />
    </figure>
  );
}

/** About the height of a file header (px), for estimates: a file's first hunk, a later one. */
export const HEAD_PX = 35;
const CONT_HEAD_PX = 29;
/** The "Before | After" row under a split block's header. */
const SIDES_PX = 23;
/** A block's header with its column labels (px), for estimates. */
export const headPx = (first: boolean, split: boolean) =>
  (first ? HEAD_PX : CONT_HEAD_PX) + (split ? SIDES_PX : 0);

/** The file header. Memoized: a new estimate of the block's size does not redraw it. */
const Head = memo(function Head({
  block,
  reason: why,
  first,
  gap,
  onOpenDiff,
  unified,
}: {
  block: DiffBlock;
  reason: BlockLayout["reason"];
  first: boolean;
  gap: number | null;
  onOpenDiff?: (fileId: string) => void;
  unified: boolean;
}) {
  const dir = block.path.includes("/") ? block.path.slice(0, block.path.lastIndexOf("/") + 1) : "";
  const { removed, added, deleted } = useMemo(
    () => ({
      removed: dedent(block.lines.map((l) => l.text)).removed,
      added: block.lines.filter((l) => l.kind === "add").length,
      deleted: block.lines.filter((l) => l.kind === "del").length,
    }),
    [block],
  );
  const reason =
    why === "long lines" ? "unified · long lines" : why === "narrow" ? "unified · narrow" : why;
  return (
    <div className={styles.head} data-block-head data-cont={first ? undefined : ""}>
      <figcaption className={styles.caption}>
        {first ? (
          <span className={styles.path} title={block.path}>
            {/* the folders give way first, from the left: the file's name always shows */}
            {dir ? <span className={styles.dir}>{`‎${dir}‎`}</span> : null}
            <span className={styles.name}>{block.path.slice(dir.length)}</span>
          </span>
        ) : (
          <span className={styles.contPath}>{block.path.slice(dir.length)}</span>
        )}
        {!first && gap !== null && gap > 0 ? (
          <span className={styles.gap}>
            ⋯ {gap} unchanged line{gap === 1 ? "" : "s"}
          </span>
        ) : null}
        <span className={styles.hunk} title={block.header}>
          {block.header}
        </span>
        <span className={styles.facts}>
          {block.context ? (
            <span className={styles.fact}>unchanged</span>
          ) : (
            <span className={styles.counts}>
              <span className={styles.plus}>+{added}</span>
              <span className={styles.minus}>−{deleted}</span>
            </span>
          )}
          {first && removed > 0 ? (
            <span
              className={styles.fact}
              title={`The ${removed} columns of indentation every line here shares are hidden`}
            >
              <span aria-hidden>indent −{removed}</span>
              <span className="visually-hidden">
                {removed} columns of indentation every line shares are hidden
              </span>
            </span>
          ) : null}
          {first && reason ? <span className={styles.fact}>{reason}</span> : null}
        </span>
        {first && onOpenDiff && !block.context ? (
          <Tooltip label="Open in Diff" position="left">
            <ActionIcon
              size="sm"
              className={styles.diffLink}
              onClick={() => onOpenDiff(block.fileId)}
              aria-label={`Open ${block.path} in the Diff view`}
            >
              <IconArrowUpRight size={15} stroke={1.8} />
            </ActionIcon>
          </Tooltip>
        ) : null}
      </figcaption>
      {unified ? null : (
        <div className={styles.sides} aria-hidden>
          <span>Before</span>
          <span>After</span>
        </div>
      )}
    </div>
  );
});

/** The lines and the open note. Memoized: a new estimate of the block's size does not redraw it. */
const Body = memo(function Body({
  block,
  notes,
  active,
  total,
  oneSide,
  focusToken,
  onSelect,
  onClose,
  highlight,
  ask,
  unified,
  breakAfter,
}: {
  block: DiffBlock;
  notes: Note[];
  active: number | null;
  total: number;
  oneSide: BlockLayout["oneSide"];
  focusToken: number;
  onSelect: (n: number | null) => void;
  onClose: (n: number) => void;
  highlight: { lineIds: Set<string>; reveal: number } | null;
  ask: NoteAsk | null;
  unified: boolean;
  /** Lines longer than this offer break points. */
  breakAfter: number;
}) {
  // the block's shared indentation goes; tokens are computed on what is shown
  const shown = useMemo(() => {
    const d = dedent(block.lines.map((l) => l.text));
    const text = new Map(block.lines.map((l, i) => [l.id, d.lines[i]!]));
    const oldIds = block.lines.filter((l) => l.kind !== "add").map((l) => l.id);
    const newIds = block.lines.filter((l) => l.kind !== "del").map((l) => l.id);
    return { text, oldIds, newIds };
  }, [block]);
  const { text } = shown;
  const lang = block.language || "text";
  const oldToks = useTokens(
    shown.oldIds.map((id) => text.get(id)!),
    lang,
  );
  const newToks = useTokens(
    shown.newIds.map((id) => text.get(id)!),
    lang,
  );
  const toks = useMemo(() => {
    const m = new Map<string, { old?: Tok[]; new?: Tok[] }>();
    for (const [i, id] of shown.oldIds.entries()) m.set(id, { old: oldToks?.[i] });
    for (const [i, id] of shown.newIds.entries()) m.set(id, { ...m.get(id), new: newToks?.[i] });
    return m;
  }, [shown, oldToks, newToks]);
  const tokensOf = (id: string, side: "old" | "new") => toks.get(id)?.[side];

  const byLine = new Map(notes.map((n) => [n.lineId, n]));
  const activeNote = notes.find((n) => n.n === active);
  const root = useRef<HTMLDivElement>(null);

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

  const hl = (id: string | undefined) => (id && highlight?.lineIds.has(id)) || undefined;
  const callout = (note: Note) => (
    <Callout
      note={note}
      total={total}
      onSelect={onSelect}
      onClose={onClose}
      {...(ask ? { ask } : {})}
    />
  );

  return (
    <div className={styles.grid} ref={root}>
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
                  oneSide={oneSide}
                  emphasis={block.emphasis.has(l.id)}
                  note={note}
                  active={isActive}
                  highlighted={hl(l.id)}
                  onSelect={onSelect}
                  breakAfter={breakAfter}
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
                        side={side}
                        text={text.get(cell.id) ?? cell.text}
                        tokens={tokensOf(cell.id, side)}
                        emphasis={block.emphasis.has(cell.id)}
                        note={note}
                        active={!!note && note === open}
                        highlighted={hl(cell.id)}
                        onSelect={onSelect}
                        breakAfter={breakAfter}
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
  );
});

/** Which callout button moved the walkthrough: the next callout focuses it. */
let handoff: "prev" | "next" | null = null;

function Callout({
  note,
  total,
  onSelect,
  onClose,
  ask,
}: {
  note: Note;
  total: number;
  onSelect: (n: number | null) => void;
  onClose: (n: number) => void;
  ask?: NoteAsk;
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
        <span
          className={styles.calloutNum}
          data-source={note.source}
          data-digits={String(note.n).length}
        >
          {note.n}
        </span>
        <span className={styles.calloutCount}>
          Note {note.n} of {total}
        </span>
        {summary ? <span className={styles.calloutKind}>Summary of this change</span> : null}
        <span className={styles.calloutNav} ref={nav}>
          <Button
            variant="subtle"
            color="gray"
            size="compact-xs"
            className={styles.calloutButton}
            data-nav="prev"
            onClick={() => walk("prev")}
            disabled={note.n <= 1}
            aria-label="Previous note"
            leftSection={<IconChevronUp size={14} stroke={2} />}
          >
            Previous
          </Button>
          <Button
            variant="subtle"
            color="gray"
            size="compact-xs"
            className={styles.calloutButton}
            data-nav="next"
            onClick={() => walk("next")}
            disabled={note.n >= total}
            aria-label="Next note"
            rightSection={<IconChevronDown size={14} stroke={2} />}
          >
            Next
          </Button>
          <CloseButton
            size="sm"
            className={styles.calloutClose}
            onClick={() => onClose(note.n)}
            aria-label="Close note"
          />
        </span>
      </div>
      <RichText text={note.text} className={styles.calloutText} />
      {ask?.onAsk && !ask.open ? (
        <Button
          variant="light"
          size="compact-xs"
          className={styles.calloutAsk}
          leftSection={<IconMessageQuestion size={14} stroke={1.8} />}
          onClick={() => ask.onAsk?.(note)}
        >
          Ask about this note →
        </Button>
      ) : null}
      {ask ? ask.render(note) : null}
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
  breakAfter: number;
}

function Side({
  id,
  no,
  kind,
  side,
  ...p
}: LineProps & { id: string; no: number | undefined; kind: Line["kind"]; side: "old" | "new" }) {
  return (
    <div
      className={styles.side}
      data-line={id}
      data-kind={kind}
      data-emphasis={p.emphasis || undefined}
      data-active-line={p.active || undefined}
      data-hl={p.highlighted}
    >
      <span className="visually-hidden">{side === "old" ? "Before:" : "After:"}</span>
      <span className={styles.no}>{no ?? ""}</span>
      <Marker kind={kind} no={no} {...p} />
      <Code text={p.text} tokens={p.tokens} breakAfter={p.breakAfter} />
    </div>
  );
}

function UnifiedLine({
  line,
  oneSide,
  ...p
}: LineProps & { line: Line; oneSide: BlockLayout["oneSide"] }) {
  const no = line.newNo ?? line.oldNo;
  return (
    <div
      className={styles.uline}
      data-line={line.id}
      data-kind={line.kind}
      data-context={oneSide ? "" : undefined}
      data-emphasis={p.emphasis || undefined}
      data-active-line={p.active || undefined}
      data-hl={p.highlighted}
    >
      {oneSide === "new" ? null : <span className={styles.no}>{line.oldNo ?? ""}</span>}
      {oneSide === "old" ? null : <span className={styles.no}>{line.newNo ?? ""}</span>}
      <Marker kind={line.kind} no={no} {...p} />
      <Code text={p.text} tokens={p.tokens} breakAfter={p.breakAfter} />
    </div>
  );
}

/** The line's +/− sign, and its note's numbered marker when it has one. */
function Marker({
  kind,
  no,
  note,
  active,
  onSelect,
}: Pick<LineProps, "note" | "active" | "onSelect"> & {
  kind: Line["kind"];
  no: number | undefined;
}) {
  return (
    <span className={styles.marker}>
      {kind === "context" ? null : (
        <>
          <span className={styles.sign} aria-hidden>
            {kind === "add" ? "+" : "−"}
          </span>
          <span className="visually-hidden">{kind === "add" ? "added" : "removed"}</span>
        </>
      )}
      {note ? (
        <button
          type="button"
          className={styles.dot}
          data-source={note.source}
          data-note={note.n}
          data-digits={String(note.n).length}
          aria-pressed={active}
          aria-label={`Note ${note.n}${no ? `, line ${no}` : ""}`}
          title={note.source === "summary" ? "Summary of this change" : undefined}
          tabIndex={active ? 0 : -1}
          onClick={() => onSelect(active ? null : note.n)}
        >
          {note.n}
        </button>
      ) : null}
    </span>
  );
}

/**
 * One line of code: its own indentation sets a hanging indent for wrapped
 * continuation lines, and lines longer than `breakAfter` offer member
 * accesses, brackets and commas as break points before a name would be
 * split. The indentation is drawn by the CSS, not by its spaces (they stay
 * in the text, hidden, for copying): see code/WrapText.tsx.
 */
const Code = memo(function Code({
  text,
  tokens,
  breakAfter,
}: {
  text: string;
  tokens: Tok[] | undefined;
  breakAfter: number;
}) {
  if (text.trim() === "") return <span className={styles.code}>{text || " "}</span>;
  const toks = tokens && tokens.map((t) => t.content).join("") === text ? tokens : undefined;
  const lead = leadOf(text);
  const body = text.slice(lead.length);
  const bodyToks = toks && lead ? dropLead(toks, lead.length) : toks;
  const style = { "--cols": String(indentWidth(text)) } as CSSProperties;
  return (
    <span className={styles.code} style={style}>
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
});
