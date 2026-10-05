import { type KeyboardEvent, memo, useDeferredValue, useEffect, useRef } from "react";
import { RichText } from "../../richtext/RichText";
import type { DiffBlock, Note } from "../walkthrough";
import styles from "./Reader.module.css";
import { motionAllowed } from "./scroll";
import { firstSentence, shortestSuffixes } from "./text";

const LAZY_ROWS = 60;
const NO_ROWS: Note[] = [];

/**
 * The walkthrough as a list beside the code, with the file named where it
 * changes. Wide: its own scroll area (the explanation pane never moves when
 * the reader steps); narrow: folded under the explanation, so the code comes
 * first. One Tab stop: ↑/↓ move between the notes.
 */
export const NoteList = memo(function NoteList({
  notes,
  active,
  last,
  blockOf,
  answers,
  wide,
  onSelect,
}: {
  notes: Note[];
  active: number | null;
  /** The note last opened (the list keeps its place while the note is closed). */
  last: number;
  blockOf: Map<string, DiffBlock>;
  /** Answers per note. */
  answers: Map<number, number>;
  wide: boolean;
  onSelect: (n: number | null) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  // a long list is drawn just after the step's first frame, without blocking it
  const shown = useDeferredValue(notes, notes.length > LAZY_ROWS ? NO_ROWS : notes);
  const paths = notes.map((n) => blockOf.get(n.blockKey)?.path ?? "");
  const labels = shortestSuffixes(paths);
  const many = new Set(paths).size > 1;
  const current = active ?? (last || null);
  const tabStop = current ?? notes[0]?.n;

  // the list follows the walkthrough inside its own scroll area, never the pane;
  // a far row is reached at once and checked again while the rows on the way
  // take their real height (and once more when a long list's rows are drawn).
  // Rows that change height later (the fonts arrive, a note gets an answer)
  // keep the row in view, until the reader moves the list themselves.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the rows' arrival is a reason to look again
  useEffect(() => {
    const el = box.current;
    if (!wide || !el || current === null) return;
    let frames = 0;
    let calm = 0;
    let raf = 0;
    let glidingUntil = 0;
    const follow = (first: boolean) => {
      const li = el.querySelector<HTMLElement>(`li[data-n="${current}"]`);
      if (!li) return;
      // in the list's own coordinates, to the fraction of a pixel (the row shows whole)
      const head = el.querySelector<HTMLElement>("[data-caption]")?.getBoundingClientRect().height;
      const origin = el.getBoundingClientRect().top + el.clientTop - el.scrollTop;
      const r = li.getBoundingClientRect();
      const top = r.top - origin - (head ?? 0);
      const bottom = r.bottom - origin;
      let to: number | null = null;
      if (top < el.scrollTop - 0.5) to = Math.floor(top);
      else if (bottom > el.scrollTop + el.clientHeight + 0.5)
        to = Math.ceil(bottom - el.clientHeight);
      if (to === null) {
        // in view: done once it stays so for two frames
        if (++calm >= 2) return;
      } else {
        calm = 0;
        const near = Math.abs(to - el.scrollTop) < el.clientHeight * 2;
        const glide = first && near && motionAllowed();
        el.scrollTo({ top: Math.max(0, to), behavior: glide ? "smooth" : "instant" });
        if (glide) {
          glidingUntil = performance.now() + 700;
          return;
        }
      }
      if (++frames < 12) raf = requestAnimationFrame(() => follow(false));
    };
    // the reader's own hand on the list ends the following
    let theirs = false;
    const mine = () => {
      theirs = true;
    };
    const events = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    for (const e of events) el.addEventListener(e, mine, { passive: true });
    let primed = false;
    const ro = new ResizeObserver(() => {
      if (!primed) {
        primed = true; // the first call only reports the size it starts with
        return;
      }
      if (theirs || performance.now() < glidingUntil) return;
      cancelAnimationFrame(raf);
      frames = 0;
      calm = 0;
      follow(false);
    });
    const list = el.querySelector("ol");
    if (list) ro.observe(list);
    follow(true);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      for (const e of events) el.removeEventListener(e, mine);
    };
  }, [current, wide, shown.length]);

  const onKeyDown = (e: KeyboardEvent<HTMLOListElement>) => {
    const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-n]")];
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (i === -1) return;
    const to =
      e.key === "ArrowDown"
        ? i + 1
        : e.key === "ArrowUp"
          ? i - 1
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? buttons.length - 1
              : null;
    if (to === null) return;
    e.preventDefault();
    buttons[Math.max(0, Math.min(buttons.length - 1, to))]?.focus();
  };

  const list = (
    <ol
      className={styles.noteList}
      aria-label="Notes in this step"
      data-note-list
      onKeyDown={onKeyDown}
    >
      {shown.map((n, i) => {
        const path = paths[i]!;
        const count = answers.get(n.n) ?? 0;
        return (
          <li
            key={n.n}
            data-n={n.n}
            data-active={n.n === active || undefined}
            data-source={n.source}
          >
            {many && path !== paths[i - 1] ? (
              <span className={styles.noteFile} title={path}>
                {labels.get(path)}
              </span>
            ) : null}
            <button
              type="button"
              data-n={n.n}
              tabIndex={n.n === tabStop ? 0 : -1}
              aria-current={n.n === active ? "true" : undefined}
              onClick={() => onSelect(n.n === active ? null : n.n)}
            >
              <span
                className={styles.noteNum}
                data-source={n.source}
                data-digits={String(n.n).length}
              >
                {n.n}
              </span>
              <span className={styles.noteText}>
                <RichText text={firstSentence(n.text)} as="span" />
                {n.source === "summary" ? (
                  <span className="visually-hidden"> (summary of this change)</span>
                ) : null}
                {count ? (
                  <span className={styles.noteAnswers}>
                    {" "}
                    · {count} answer{count === 1 ? "" : "s"}
                  </span>
                ) : null}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );

  if (!wide)
    return (
      <details className={styles.noteFold}>
        <summary>
          {notes.length} note{notes.length === 1 ? "" : "s"} in this step
        </summary>
        {list}
      </details>
    );
  return (
    <div className={styles.noteScroll} ref={box}>
      <p className={styles.noteCaption} data-caption>
        Notes{" "}
        <span className={styles.noteCaptionCount}>
          · {active ? `${active} of ${notes.length}` : notes.length}
        </span>
      </p>
      {list}
    </div>
  );
});
