import { type ChangeStory, describeSource, richTextToPlain } from "@himyc/schema";
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import type { StoryModel } from "../data/model";
import { api } from "../data/source";
import { Diagram, Morph } from "../diagram/Diagram";
import { ExportMenu } from "../export/ExportMenu";
import { RichText } from "../richtext/RichText";
import { useMedia } from "../ui/hooks";
import { AskBox, type AskBoxHandle } from "./AskBox";
import { StoryContext } from "./context";
import { Divider } from "./Divider";
import { EVIDENCE, fmtDate, OtherChanges, PERSPECTIVE, Provenance, SevenAnswers } from "./parts";
import { usePref } from "./prefs";
import { type DiffView, reveal, SplitDiff } from "./SplitDiff";
import styles from "./StoryStepper.module.css";
import { buildSteps, type DiffBlock, type Note, type Step } from "./walkthrough";

/** Two panes that scroll on their own; below this the page is one column. */
export const WIDE = "(min-width: 1100px) and (min-height: 560px)";
/** Below this code-pane width the diff is unified unless the reader chose otherwise. */
const SPLIT_MIN_PX = 800;

const parseFraction = (raw: string) => {
  const f = Number.parseFloat(raw);
  return f > 0 && f < 1 ? f : null;
};
const parseView = (raw: string) => (raw === "split" || raw === "unified" ? raw : null);

/**
 * The story as a horizontal stepper (owner's direction, 2026-10-04): one step
 * at a time. On wide screens a step fills the window as two panes that scroll
 * independently — the explanation and the code — with a divider between
 * them. Code steps show the change as git-diff blocks with a walkthrough of
 * numbered notes; next/previous walk the notes first, then the steps.
 */
export function StoryStepper({
  model,
  basePath,
  storyId = null,
}: {
  model: StoryModel;
  basePath: string;
  /** Set for stories served by the local engine: questions can be asked. */
  storyId?: string | null;
}) {
  const navigate = useNavigate();
  const steps = useMemo(() => buildSteps(model), [model]);
  const initial = Math.max(
    0,
    steps.findIndex((s) => s.id === location.hash.slice(1)),
  );
  const [index, setIndex] = useState(initial);
  const [note, setNoteState] = useState<number | null>(() =>
    steps[initial]?.notes.length ? 1 : null,
  );
  const [focusToken, setFocusToken] = useState(0);
  /** Moving between notes brings the note into view. */
  const setNote = useCallback((n: number | null) => {
    setNoteState(n);
    setFocusToken((t) => t + 1);
  }, []);
  const step = steps[index]!;
  const stepperRef = useRef<HTMLOListElement>(null);
  const wide = useMedia(WIDE);

  const go = useCallback(
    (i: number, n: "first" | "last" | null = "first") => {
      const next = Math.min(steps.length - 1, Math.max(0, i));
      const s = steps[next]!;
      setIndex(next);
      setNoteState(
        s.notes.length ? (n === "last" ? s.notes.length : n === "first" ? 1 : null) : null,
      );
      setFocusToken(n === "last" ? 1 : 0);
      history.replaceState(null, "", `#${s.id}`);
      scrollTo({ top: 0, behavior: "smooth" });
    },
    [steps],
  );

  /** Next: the next note of this step, else the next step. */
  const forward = useCallback(() => {
    if (note !== null && note < step.notes.length) setNote(note + 1);
    else if (note === null && step.notes.length) setNote(1);
    else if (index < steps.length - 1) go(index + 1);
  }, [note, step, index, steps.length, go, setNote]);
  const back = useCallback(() => {
    if (note !== null && note > 1) setNote(note - 1);
    else if (index > 0) go(index - 1, "last");
  }, [note, index, go, setNote]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (
        (e.target as HTMLElement).closest(
          "input, textarea, select, [contenteditable], [role=separator]",
        )
      )
        return;
      if (e.key === "ArrowRight" || e.key === "j") {
        e.preventDefault();
        forward();
      } else if (e.key === "ArrowLeft" || e.key === "k") {
        e.preventDefault();
        back();
      } else if (e.key === "]") go(index + 1);
      else if (e.key === "[") go(index - 1);
      else if (e.key === "Escape") setNote(null);
      else if (e.key === "d") navigate(`${basePath}/diff`);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [forward, back, go, index, navigate, basePath, setNote]);

  // keep the current step visible in the stepper
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the step changes
  useEffect(() => {
    const list = stepperRef.current;
    const el = list?.querySelector('[aria-current="step"]')?.closest("li");
    if (!el || !list || list.scrollWidth <= list.clientWidth) return;
    const [r, lr] = [el.getBoundingClientRect(), list.getBoundingClientRect()];
    list.scrollBy({ left: r.left - lr.left - (lr.width - r.width) / 2, behavior: "smooth" });
  }, [index]);

  // references in the text: hovering marks their lines, clicking goes to them
  const [preview, setPreview] = useState<string | null>(null);
  const [follow, setFollow] = useState<{ refId: string; token: number } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new step starts clean
  useEffect(() => {
    setPreview(null);
    setFollow(null);
  }, [step.id]);
  const ctx = {
    model,
    previewRef: setPreview,
    focusRef: (refId: string) => {
      // a reference in the text: open the note anchored on its code, else show the code
      const ids = linesOfRef(model, refId);
      const hit = step.notes.find((n) => ids.has(n.lineId));
      if (hit) setNote(hit.n);
      else if (step.blocks.some((b) => b.lines.some((l) => ids.has(l.id))))
        setFollow({ refId, token: Date.now() });
      else navigate(`${basePath}/diff#ref=${refId}`);
    },
    openInDiff: (refId: string) => navigate(`${basePath}/diff#ref=${refId}`),
    goToConcept: (conceptId: string) => {
      const i = steps.findIndex((s) => s.concept?.id === conceptId);
      if (i !== -1) go(i);
    },
    previewedRef: preview,
  };
  const highlight = useMemo(
    () => ({
      lineIds: linesOfRef(model, preview ?? follow?.refId ?? null),
      reveal: preview ? 0 : (follow?.token ?? 0),
    }),
    [model, preview, follow],
  );

  const colophon = (
    <footer className={styles.colophon}>
      <Provenance model={model} />
      <p className={styles.keys}>
        <kbd>←</kbd> <kbd>→</kbd> notes and steps · <kbd>[</kbd> <kbd>]</kbd> steps · <kbd>d</kbd>{" "}
        diff · <kbd>Esc</kbd> closes a note
      </p>
    </footer>
  );

  return (
    <StoryContext.Provider value={ctx}>
      <div className={styles.reader}>
        <Header model={model} storyId={storyId} />
        <nav className={styles.stepperWrap} aria-label="Steps">
          <ol className={styles.stepper} ref={stepperRef}>
            {steps.map((s, i) => (
              <li
                key={s.id}
                data-state={i < index ? "done" : i === index ? "current" : "next"}
                data-kind={s.kind}
              >
                <button
                  type="button"
                  onClick={() => go(i)}
                  aria-current={i === index ? "step" : undefined}
                  title={s.title}
                >
                  <span className={styles.stepNum}>{s.numeral || "—"}</span>
                  <span className={styles.stepLabel}>{s.label}</span>
                </button>
              </li>
            ))}
          </ol>
        </nav>

        <main className={styles.step} data-step={step.id} data-kind={step.kind} key={step.id}>
          <StepBody
            storyId={storyId}
            step={step}
            note={note}
            setNote={setNote}
            focusToken={focusToken}
            model={model}
            basePath={basePath}
            wide={wide}
            highlight={highlight}
            colophon={wide ? colophon : null}
          />
        </main>

        <nav className={styles.pager} aria-label="Walkthrough">
          <button type="button" onClick={back} disabled={index === 0 && (note ?? 1) <= 1}>
            ← Previous
          </button>
          <span className={styles.position}>
            Step {index + 1} of {steps.length}
            {step.notes.length && note ? ` · note ${note} of ${step.notes.length}` : ""}
          </span>
          <button
            type="button"
            onClick={forward}
            disabled={index === steps.length - 1 && (note ?? 0) >= step.notes.length}
            className={styles.next}
          >
            {note !== null && note < step.notes.length
              ? "Next note →"
              : note === null && step.notes.length
                ? "First note →"
                : index < steps.length - 1
                  ? `Next: ${steps[index + 1]!.label} →`
                  : "The end"}
          </button>
        </nav>
      </div>
      {wide ? null : colophon}
    </StoryContext.Provider>
  );
}

function Header({ model, storyId }: { model: StoryModel; storyId: string | null }) {
  const s = model.story;
  const st = model.stats;
  const date = s.meta.mergedAt ?? s.meta.createdAt;
  const kind =
    s.source.kind === "github-pr"
      ? `pull request #${s.source.number}`
      : s.source.kind.includes("commit")
        ? "commit"
        : "range";
  return (
    <header className={styles.header} id="start">
      <div className={styles.headTop}>
        <p className={styles.dateline}>
          <span className={styles.repo}>
            {describeSource(s.source, { short: true }).split(/[#@ ]/)[0]}
          </span>
          <span>{kind}</span>
          {date ? <span>{fmtDate(date)}</span> : null}
          {s.meta.authors.length ? (
            <span>{s.meta.authors.map((a) => a.name).join(", ")}</span>
          ) : null}
          <span>
            {st.files} file{st.files === 1 ? "" : "s"} · {st.storyFiles} in the story
          </span>
        </p>
        <div className={styles.headActions}>
          <ExportMenu model={model} storyId={storyId} />
        </div>
      </div>
      <h1 className={styles.headline}>
        <RichText text={s.headline} as="span" />
      </h1>
      <StoryNotice story={s} />
    </header>
  );
}

/** Partial stories say so up front; a long list of warnings folds into one line. */
function StoryNotice({ story: s }: { story: ChangeStory }) {
  const partial = s.status === "partial" || s.status === "failed";
  if (!partial && s.warnings.length === 0) return null;
  const brief = s.warnings.length <= 1 && (s.warnings[0]?.message.length ?? 0) <= 140;
  return (
    <div className={styles.notice} role="note" aria-label="About this story">
      {partial ? (
        <strong className={styles.noticeLead}>Parts of this story could not be written.</strong>
      ) : null}
      {brief ? (
        s.warnings.map((w) => <span key={w.code + w.message}> {w.message}</span>)
      ) : (
        <details className={styles.noticeMore}>
          <summary>
            {s.warnings.length} note{s.warnings.length === 1 ? "" : "s"} about this story
          </summary>
          <ul>
            {s.warnings.map((w, i) => (
              <li key={i}>{w.message}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function StepBody({
  storyId,
  step,
  note,
  setNote,
  focusToken,
  model,
  basePath,
  wide,
  highlight,
  colophon,
}: {
  storyId: string | null;
  step: Step;
  note: number | null;
  setNote: (n: number | null) => void;
  focusToken: number;
  model: StoryModel;
  basePath: string;
  wide: boolean;
  highlight: { lineIds: Set<string>; reveal: number };
  colophon: React.ReactNode;
}) {
  const navigate = useNavigate();
  const s = model.story;
  const [morph, setMorph] = useState<"before" | "after">("before");
  const [askNote, setAskNote] = useState<{ n: number; text: string } | null>(null);
  const askRef = useRef<AskBoxHandle>(null);
  const panesRef = useRef<HTMLDivElement>(null);
  const codeRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const [split, setSplit] = usePref("himyc-explain-width", parseFraction);
  const [viewPref, setViewPref] = usePref<DiffView>("himyc-diff-view", parseView);
  const roomy = useWiderThan(codeRef, SPLIT_MIN_PX, () => codePaneGuess(wide, split));
  const view: DiffView = viewPref ?? (roomy ? "split" : "unified");
  const live = !!storyId && api.connected;
  // stable, so the (memoized) blocks a move does not touch skip re-rendering
  const askAbout = useCallback((n: Note) => {
    setAskNote({ n: n.n, text: n.text });
    askRef.current?.focus();
  }, []);
  const openDiff = useCallback(
    (fileId: string) => navigate(`${basePath}/diff#file-${fileId}`),
    [navigate, basePath],
  );
  const notesOf = useMemo(() => {
    const m = new Map<string, Note[]>();
    for (const n of step.notes) m.set(n.blockKey, [...(m.get(n.blockKey) ?? []), n]);
    return m;
  }, [step]);
  const c = step.concept;

  // the note list follows the walkthrough (inside its own pane only)
  // biome-ignore lint/correctness/useExhaustiveDependencies: when the reader moves
  useEffect(() => {
    if (!wide || !focusToken) return;
    listRef.current
      ?.querySelector("[data-active]")
      ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [focusToken]);

  const diagrams = [
    ...(step.kind === "problem" ? (s.problem?.body ?? []) : []),
    ...(step.kind === "solution" ? (s.solution?.body ?? []) : []),
    ...(c?.body ?? []),
  ].flatMap((b) => (b.type === "diagram" ? [b.diagram] : []));
  const hasMorph = step.kind === "solution" && !!s.solution?.beforeAfter;
  const hasSynthesis = step.kind === "synthesis" && !!s.synthesis;
  const figuresFirst = hasMorph || hasSynthesis || diagrams.length > 0;

  // entering a code step with a note open: its line is in view in the code
  // pane (a figure above the code is seen first; the explanation starts at
  // its top; a narrow page is not moved)
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the step opens
  useEffect(() => {
    if (!wide || figuresFirst) return;
    const el = codeRef.current?.querySelector<HTMLElement>("[data-active-line]");
    if (el) reveal(el, { ifNeeded: true, smooth: false });
  }, []);

  const ask = (
    <AskBox
      ref={askRef}
      api={api}
      storyId={storyId}
      stepId={step.id}
      stepLabel={step.label}
      note={askNote}
      onClearNote={() => setAskNote(null)}
      suggestions={c?.suggestedQuestions ?? []}
    />
  );

  if (step.kind === "other")
    return (
      <Pane className={styles.single} kind="text" label="Other changes">
        <OtherChanges model={model} />
        <div className={styles.askOther}>{ask}</div>
        {colophon}
      </Pane>
    );

  const blockOf = new Map(step.blocks.map((b) => [b.key, b]));
  const text = (
    <>
      {step.kicker ? <p className={styles.kicker}>{step.kicker}</p> : null}
      <h2 className={styles.title}>{step.title}</h2>
      {step.kind === "problem" && s.problem ? (
        <>
          <p className={styles.lede}>
            {PERSPECTIVE[s.problem.perspective]} ·{" "}
            <span data-evidence={s.problem.evidenceSummary}>
              {EVIDENCE[s.problem.evidenceSummary]}
            </span>
          </p>
          <p className={styles.label}>Who it affected</p>
          <RichText text={s.problem.affected} className={styles.prose} />
        </>
      ) : null}
      {c ? <RichText text={c.thesis} className={styles.thesis} /> : null}
      {step.kind === "synthesis" && s.synthesis ? (
        <RichText text={s.synthesis.summary} className={styles.prose} />
      ) : null}
      {step.prose.map((b, i) =>
        b.type === "prose" || b.type === "aside" ? (
          <RichText key={i} text={b.text} className={styles.prose} />
        ) : null,
      )}
      {step.kind === "solution" && s.solution ? (
        <>
          <p className={styles.label}>Why it works</p>
          <RichText text={s.solution.whyItWorks} className={styles.prose} />
        </>
      ) : null}
      {c?.why ? (
        <>
          <p className={styles.label}>Why this way</p>
          <RichText text={c.why} className={styles.prose} />
        </>
      ) : null}
      {step.notes.length ? (
        <NoteList
          listRef={listRef}
          notes={step.notes}
          active={note}
          blockOf={blockOf}
          onSelect={setNote}
        />
      ) : null}
      {c?.bridge.learned ? (
        <p className={styles.learned}>
          <RichText text={c.bridge.learned} as="span" />
        </p>
      ) : null}
    </>
  );

  const hasVisual = hasMorph || hasSynthesis || diagrams.length > 0 || step.blocks.length > 0;
  const changed = step.blocks.filter((b) => !b.context);
  const files = new Set(step.blocks.map((b) => b.path)).size;
  const revealIn = step.blocks.find((b) => b.lines.some((l) => highlight.lineIds.has(l.id)))?.key;

  if (!hasVisual)
    return (
      <Pane className={styles.single} kind="text" label="Explanation">
        <div className={styles.measure}>
          {text}
          {ask}
        </div>
        {colophon}
      </Pane>
    );

  return (
    <>
      <div
        className={styles.panes}
        ref={panesRef}
        data-has-code={step.blocks.length > 0 || undefined}
        style={
          split ? ({ "--explain-w": `${(split * 100).toFixed(2)}%` } as CSSProperties) : undefined
        }
      >
        <Pane className={styles.textPane} id={`explain-${step.id}`} kind="text" label="Explanation">
          {text}
          {wide ? ask : null}
          {colophon}
        </Pane>
        {wide ? (
          <Divider
            panes={panesRef}
            value={split}
            onChange={setSplit}
            controls={`explain-${step.id}`}
          />
        ) : null}
        <Pane
          className={styles.codePane}
          ref={codeRef}
          kind="code"
          label={step.blocks.length ? "The change" : "Figures"}
        >
          {step.blocks.length ? (
            <div className={styles.paneHead} data-pane-head>
              <span className={styles.paneCount}>
                {[
                  count(changed.length, "changed block"),
                  count(step.blocks.length - changed.length, "unchanged excerpt"),
                  count(files, "file"),
                  count(step.notes.length, "note"),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              {changed.length ? (
                <fieldset className={styles.viewSwitch}>
                  <legend className="visually-hidden">Diff layout</legend>
                  {(["split", "unified"] as const).map((v) => (
                    <button
                      key={v}
                      type="button"
                      aria-pressed={view === v}
                      onClick={() => setViewPref(v)}
                    >
                      {v === "split" ? "Split" : "Unified"}
                    </button>
                  ))}
                </fieldset>
              ) : null}
            </div>
          ) : null}
          <div className={styles.visual}>
            {hasMorph ? (
              <Morph value={s.solution!.beforeAfter!} show={morph} onShow={setMorph} />
            ) : null}
            {hasSynthesis ? (
              <>
                <Diagram spec={s.synthesis!.flow} />
                <SevenAnswers />
              </>
            ) : null}
            {diagrams.map((d) => (
              <Diagram key={d.id} spec={d} />
            ))}
            {step.blocks.map((b) => {
              const notes = notesOf.get(b.key) ?? NO_NOTES;
              const here = note !== null && notes.some((n) => n.n === note);
              const lit =
                highlight.lineIds.size && b.lines.some((l) => highlight.lineIds.has(l.id));
              return (
                <SplitDiff
                  key={b.key}
                  block={b}
                  notes={notes}
                  active={here ? note : null}
                  total={step.notes.length}
                  view={view}
                  onSelect={setNote}
                  focusToken={here ? focusToken : 0}
                  highlight={
                    lit
                      ? {
                          lineIds: highlight.lineIds,
                          reveal: b.key === revealIn ? highlight.reveal : 0,
                        }
                      : null
                  }
                  {...(live ? { onAsk: askAbout } : {})}
                  onOpenDiff={openDiff}
                />
              );
            })}
          </div>
        </Pane>
      </div>
      {wide ? null : <div className={styles.askNarrow}>{ask}</div>}
    </>
  );
}

/**
 * A pane of the step. In the wide layout each pane scrolls on its own, so it
 * takes keyboard focus (arrow keys and Page Up/Down scroll it) — a scrollable
 * region must be reachable without a mouse.
 */
function Pane({
  className,
  kind,
  label,
  id,
  ref,
  children,
}: {
  className: string | undefined;
  kind: "text" | "code";
  label: string;
  id?: string;
  ref?: React.Ref<HTMLElement>;
  children: React.ReactNode;
}) {
  return (
    <section
      className={className}
      id={id}
      ref={ref}
      data-pane={kind}
      aria-label={label}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be keyboard-reachable (WCAG 2.1.1)
      tabIndex={0}
    >
      {children}
    </section>
  );
}

/** The walkthrough as a list beside the code, with the file named where it changes. */
function NoteList({
  listRef,
  notes,
  active,
  blockOf,
  onSelect,
}: {
  listRef: React.RefObject<HTMLOListElement | null>;
  notes: Note[];
  active: number | null;
  blockOf: Map<string, DiffBlock>;
  onSelect: (n: number | null) => void;
}) {
  const paths = new Set(notes.map((n) => blockOf.get(n.blockKey)?.path));
  return (
    <ol className={styles.noteList} aria-label="Notes in this step" ref={listRef}>
      {notes.map((n, i) => {
        const path = blockOf.get(n.blockKey)?.path ?? "";
        const prev = i ? blockOf.get(notes[i - 1]!.blockKey)?.path : null;
        return (
          <li key={n.n} data-active={n.n === active || undefined} data-source={n.source}>
            {paths.size > 1 && path !== prev ? (
              <span className={styles.noteFile} title={path}>
                {path.slice(path.lastIndexOf("/") + 1)}
              </span>
            ) : null}
            <button type="button" onClick={() => onSelect(n.n === active ? null : n.n)}>
              <span className={styles.noteNum} data-source={n.source}>
                {n.n}
              </span>
              <span className={styles.noteText}>
                {firstSentence(n.text)}
                {n.source === "summary" ? (
                  <span className="visually-hidden"> (summary of this change)</span>
                ) : null}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

const NO_NOTES: Note[] = [];

/**
 * The code pane's width before it is measured, from the layout in
 * StoryStepper.module.css — a good first guess spares a big step a second
 * render in the other diff layout.
 */
function codePaneGuess(wide: boolean, split: number | null): number {
  if (typeof innerWidth !== "number") return 1000;
  const rem = 16;
  if (!wide) return innerWidth - 4 * rem;
  const text = split
    ? Math.min(Math.max(17 * rem, split * innerWidth), 0.62 * innerWidth)
    : Math.min(Math.max(20 * rem, 0.27 * innerWidth), 32 * rem);
  return innerWidth - text - 0.75 * rem - (innerWidth >= 1800 ? 4 : 3) * rem;
}

/**
 * Whether an element is at least `px` wide, kept up to date. Only crossing
 * the threshold re-renders (not every pixel of a divider drag).
 */
function useWiderThan(
  ref: React.RefObject<HTMLElement | null>,
  px: number,
  guess: () => number,
): boolean {
  const [wide, setWide] = useState(() => guess() >= px);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWide(e!.contentRect.width >= px));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, px]);
  return wide;
}

/** The diff lines a reference covers. */
const linesOfRef = (model: StoryModel, refId: string | null) =>
  new Set(refId ? (model.resolve(refId)?.lines.map((l) => l.id) ?? []) : []);

const count = (n: number, what: string) => (n ? `${n} ${what}${n === 1 ? "" : "s"}` : "");

/** A plain first sentence for the note list (tokens dropped: no nested buttons). */
function firstSentence(t: string): string {
  const plain = richTextToPlain(t.split("\n")[0]!.replace(/\{\{(ref|claim|concept):[^}]+\}\}/g, ""))
    .replace(/\s+([.,;:])/g, "$1")
    .trim();
  const m = /^(.{20,140}?[.!?])(\s|$)/.exec(plain);
  return m ? m[1]! : plain.length > 140 ? `${plain.slice(0, 139)}…` : plain;
}
