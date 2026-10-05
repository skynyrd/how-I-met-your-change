import { richTextToPlain } from "@himyc/schema";
import { Badge } from "@mantine/core";
import { IconBulb } from "@tabler/icons-react";
import {
  type CSSProperties,
  Fragment,
  type ReactNode,
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useNavigate } from "react-router";
import type { StoryModel } from "../../data/model";
import { api } from "../../data/source";
import { Diagram, Morph } from "../../diagram/Diagram";
import { RichText } from "../../richtext/RichText";
import { AskBox } from "../AskBox";
import { Divider } from "../Divider";
import { EVIDENCE, OtherChanges, PERSPECTIVE, SevenAnswers } from "../parts";
import { usePref } from "../prefs";
import { headPx, type NoteAsk, SplitDiff } from "../SplitDiff";
import styles from "../StoryStepper.module.css";
import type { Note, Step } from "../walkthrough";
import { FilesMenu } from "./FilesMenu";
import { type FileEntry, fileOverview, groupBlocks } from "./groups";
import { useAnswers, useColumns, useLazyBlocks } from "./hooks";
import { type BlockLayout, decideLayouts, parseViewPref, type ViewPref } from "./layout";
import { OUTLINE, OUTLINE_REM } from "./media";
import { NoteList } from "./NoteList";
import { reveal } from "./scroll";

const parseFraction = (raw: string) => {
  const f = Number.parseFloat(raw);
  return f > 0 && f < 1 ? f : null;
};

const NO_NOTES: Note[] = [];
const VIEWS: { id: ViewPref; label: string }[] = [
  { id: "auto", label: "Auto" },
  { id: "split", label: "Split" },
  { id: "unified", label: "Unified" },
];

/**
 * One step: the explanation and the code (diff blocks with numbered notes),
 * or the figures. Wide: two panes that scroll on their own with a divider
 * between them; narrow: one column, the code right after the explanation.
 */
export function StepBody({
  storyId,
  step,
  position,
  note,
  last,
  setNote,
  closeNote,
  focusToken,
  model,
  basePath,
  wide,
  highlight,
  colophon,
  pager,
}: {
  storyId: string | null;
  step: Step;
  /** The step's place in the story (0-based) and the number of steps. */
  position: { index: number; total: number };
  note: number | null;
  /** The note last opened in this step (0: none). */
  last: number;
  setNote: (n: number | null) => void;
  closeNote: (n: number) => void;
  focusToken: number;
  model: StoryModel;
  basePath: string;
  wide: boolean;
  highlight: { lineIds: Set<string>; reveal: number };
  colophon: ReactNode;
  /** The walkthrough's pager, at the foot of the explanation (two-pane layout only). */
  pager: ReactNode;
}) {
  const navigate = useNavigate();
  const s = model.story;
  const [morph, setMorph] = useState<"before" | "after">("before");
  const panesRef = useRef<HTMLDivElement>(null);
  const codeRef = useRef<HTMLElement>(null);
  const visualRef = useRef<HTMLDivElement>(null);
  const probeRef = useRef<HTMLSpanElement>(null);
  const [split, setSplit] = usePref("himyc-explain-width", parseFraction);
  const [storedView, storeView] = usePref<ViewPref>("himyc-diff-view", parseViewPref);
  const viewPref: ViewPref = storedView ?? "auto";
  const setViewPref = (v: ViewPref) => startTransition(() => storeView(v === "auto" ? null : v));
  const live = !!storyId && api.connected;
  const [answers, addAnswer] = useAnswers(api, storyId, step.id);
  const [askOpen, setAskOpen] = useState<number | null>(null);
  const c = step.concept;

  const notesOf = useMemo(() => {
    const m = new Map<string, Note[]>();
    for (const n of step.notes) m.set(n.blockKey, [...(m.get(n.blockKey) ?? []), n]);
    return m;
  }, [step]);
  const blockOf = useMemo(() => new Map(step.blocks.map((b) => [b.key, b])), [step]);
  const groups = useMemo(() => groupBlocks(step.blocks), [step]);
  const files = useMemo(() => fileOverview(step.blocks, step.notes), [step]);

  // columns of code the pane offers, and how each file reads at that width
  const wideMarks = step.notes.length >= 100;
  const markRem = wideMarks ? 2.7 : 2;
  const { cols, lineH, remeasure } = useColumns(visualRef, probeRef, markRem, () =>
    codePaneGuess(wide, split),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: a released divider re-measures
  useEffect(() => remeasure(), [split]);
  // a block whose layout did not change keeps the same object (its memoized block is not redrawn)
  const lastLayouts = useRef(new Map<string, BlockLayout>());
  const layouts = useMemo(() => {
    const next = decideLayouts(step.blocks, cols, viewPref);
    for (const [k, l] of next) {
      const old = lastLayouts.current.get(k);
      if (
        old &&
        old.view === l.view &&
        old.reason === l.reason &&
        old.oneSide === l.oneSide &&
        old.rows === l.rows &&
        old.digits === l.digits &&
        old.breakAfter === l.breakAfter
      )
        next.set(k, old);
    }
    lastLayouts.current = next;
    return next;
  }, [step, cols, viewPref]);

  // lazy blocks: the open note's and a followed reference's are always drawn
  const activeBlock = step.notes.find((n) => n.n === note)?.blockKey;
  const revealIn = step.blocks.find((b) => b.lines.some((l) => highlight.lineIds.has(l.id)))?.key;
  const followBlock = highlight.reveal ? revealIn : undefined;
  const order = useMemo(() => step.blocks.map((b) => b.key), [step]);
  const { isMounted, observe } = useLazyBlocks(order, [activeBlock, followBlock], codeRef, wide);
  // a block laid out for a note stays laid out: switching it back to `content-visibility:
  // auto` while in view would collapse it to its estimate for a frame and jump the pane
  const forced = useRef(new Set<string>());
  for (const k of [activeBlock, followBlock]) if (k) forced.current.add(k);

  const openDiff = useCallback(
    (fileId: string) => navigate(`${basePath}/diff#file-${fileId}`, { state: { from: "story" } }),
    [navigate, basePath],
  );
  const onAsk = useCallback((n: Note) => setAskOpen(n.n), []);
  // a note's question box closes when the reader moves on
  useEffect(() => {
    setAskOpen((open) => (open === note ? open : null));
  }, [note]);
  const answersOf = useMemo(() => {
    const m = new Map<number, number>();
    for (const a of answers) if (a.note) m.set(a.note.n, (m.get(a.note.n) ?? 0) + 1);
    return m;
  }, [answers]);

  const diagrams = [
    ...(step.kind === "problem" ? (s.problem?.body ?? []) : []),
    ...(step.kind === "solution" ? (s.solution?.body ?? []) : []),
    ...(c?.body ?? []),
  ].flatMap((b) => (b.type === "diagram" ? [b.diagram] : []));
  const hasMorph = step.kind === "solution" && !!s.solution?.beforeAfter;
  const hasSynthesis = step.kind === "synthesis" && !!s.synthesis;
  const figuresFirst = hasMorph || hasSynthesis || diagrams.length > 0;

  // entering a step with a note open: after the first paint, its line comes
  // into view in the code pane if it is not (a figure above the code is seen
  // first; the first note of the first block needs nothing). On a phone the
  // page moves only to a note the reader came back to, not to the first one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the step opens
  useEffect(() => {
    if (figuresFirst || note === null || !step.blocks.length) return;
    if (note === 1 && (!wide || activeBlock === step.blocks[0]?.key)) return;
    const id = requestAnimationFrame(() => {
      const el = codeRef.current?.querySelector<HTMLElement>("[data-active-line]");
      if (el) reveal(el, { ifNeeded: wide, smooth: false });
    });
    return () => cancelAnimationFrame(id);
  }, []);

  // the window crosses between one column and two panes (snapped to half a
  // screen, say): the open note's line comes back into view in the new layout
  const layoutSeen = useRef(wide);
  useEffect(() => {
    if (layoutSeen.current === wide) return;
    layoutSeen.current = wide;
    const id = requestAnimationFrame(() => {
      const el = codeRef.current?.querySelector<HTMLElement>("[data-active-line]");
      if (el) reveal(el, { smooth: false });
    });
    return () => cancelAnimationFrame(id);
  }, [wide]);

  const noteAsk = useCallback(
    (n: Note): NoteAsk => ({
      open: askOpen === n.n,
      ...(live ? { onAsk } : {}),
      render: (x: Note) => (
        <AskBox
          api={api}
          storyId={storyId}
          stepId={step.id}
          stepLabel={step.label}
          note={{ n: x.n, text: x.text }}
          answers={answers.filter((a) => a.note?.n === x.n)}
          onAnswer={addAnswer}
          open={askOpen === x.n}
          onClose={() => setAskOpen(null)}
        />
      ),
    }),
    [askOpen, live, onAsk, storyId, step.id, step.label, answers, addAnswer],
  );

  const ask = (
    <AskBox
      api={api}
      storyId={storyId}
      stepId={step.id}
      stepLabel={step.label}
      note={null}
      answers={answers.filter((a) => !a.note)}
      onAnswer={addAnswer}
      elsewhere={
        askOpen !== null && note === askOpen ? { n: askOpen, onBack: () => setAskOpen(null) } : null
      }
      suggestions={c?.suggestedQuestions ?? []}
    />
  );

  /** A pane alone in the step (no code, no figures): the pager at its foot when the pane scrolls. */
  const alone = (label: string, body: ReactNode) => (
    <div className={styles.singleCol}>
      <Pane className={styles.single} kind="text" label={label} scrolls={wide}>
        {body}
        {colophon}
      </Pane>
      {pager ? <div className={styles.singleFoot}>{pager}</div> : null}
    </div>
  );

  if (step.kind === "other")
    return alone(
      "Other changes",
      <div className={styles.measureWide}>
        <OtherChanges model={model} />
        <div className={styles.askOther}>{ask}</div>
      </div>,
    );

  // a paragraph that only repeats the thesis (a step that could not be written) is said once
  const thesis = c ? plain(c.thesis) : "";
  const prose = step.prose.filter(
    (b) => (b.type === "prose" || b.type === "aside") && (!thesis || plain(b.text) !== thesis),
  );
  const text = (
    <>
      <header className={styles.stepHead}>
        <p className={styles.kicker}>
          <span className={styles.stepOf}>
            Step {position.index + 1} of {position.total}
          </span>
          {step.kicker ? <span className={styles.kickerText}>{step.kicker}</span> : null}
        </p>
        <h2 className={styles.title} tabIndex={-1}>
          {step.title}
        </h2>
      </header>
      {step.kind === "problem" && s.problem ? (
        <>
          <p className={styles.lede}>
            <span>{PERSPECTIVE[s.problem.perspective]}</span>
            <Badge
              component="span"
              variant="default"
              className={styles.evidence}
              data-evidence={s.problem.evidenceSummary}
            >
              {EVIDENCE[s.problem.evidenceSummary]}
            </Badge>
          </p>
          <h3 className={styles.label}>Who it affected</h3>
          <RichText text={s.problem.affected} className={styles.prose} />
        </>
      ) : null}
      {c ? <RichText text={c.thesis} className={styles.thesis} /> : null}
      {step.kind === "synthesis" && s.synthesis ? (
        <RichText text={s.synthesis.summary} className={styles.prose} />
      ) : null}
      {prose.map((b, i) =>
        "text" in b && typeof b.text === "string" ? (
          <RichText
            key={i}
            text={b.text}
            className={b.type === "aside" ? styles.aside : styles.prose}
          />
        ) : null,
      )}
      {step.kind === "solution" && s.solution ? (
        <>
          <h3 className={styles.label}>Why it works</h3>
          <RichText text={s.solution.whyItWorks} className={styles.prose} />
        </>
      ) : null}
      {c?.why ? (
        <>
          <h3 className={styles.label}>Why this way</h3>
          <RichText text={c.why} className={styles.prose} />
        </>
      ) : null}
      {step.notes.length ? (
        <NoteList
          notes={step.notes}
          active={note}
          last={last}
          blockOf={blockOf}
          answers={answersOf}
          wide={wide}
          onSelect={setNote}
        />
      ) : null}
      {c?.bridge.learned ? (
        <div className={styles.learned}>
          <IconBulb size={16} stroke={1.8} className={styles.learnedIcon} aria-hidden />
          <p>
            <span className={styles.learnedLabel}>Takeaway</span>
            <RichText text={c.bridge.learned} as="span" />
          </p>
        </div>
      ) : null}
    </>
  );

  const hasVisual = hasMorph || hasSynthesis || diagrams.length > 0 || step.blocks.length > 0;
  const changed = step.blocks.filter((b) => !b.context);

  if (!hasVisual)
    return alone(
      "Explanation",
      <div className={styles.measure}>
        {text}
        {ask}
      </div>,
    );

  const chooseFile = (f: FileEntry) => {
    const first = f.notes[0];
    if (first !== undefined) {
      setNote(first);
      requestAnimationFrame(() =>
        requestAnimationFrame(() =>
          codeRef.current
            ?.querySelector<HTMLElement>(`[data-note="${first}"]`)
            ?.focus({ preventScroll: true }),
        ),
      );
    } else {
      const el = codeRef.current?.querySelector<HTMLElement>(`[data-block="${f.firstBlock}"]`);
      if (el) reveal(el);
    }
  };

  return (
    <>
      <div
        className={styles.panes}
        ref={panesRef}
        style={
          split ? ({ "--explain-w": `${(split * 100).toFixed(2)}%` } as CSSProperties) : undefined
        }
      >
        <div className={styles.textCol} id={`explain-${step.id}`}>
          <Pane className={styles.textPane} kind="text" label="Explanation" scrolls={wide}>
            {text}
            {wide ? ask : null}
            {colophon}
          </Pane>
          {pager ? <div className={styles.textFoot}>{pager}</div> : null}
        </div>
        {wide ? (
          <Divider
            panes={panesRef}
            value={split}
            onChange={setSplit}
            controls={`explain-${step.id}`}
            lines={step.blocks.reduce((a, b) => a + b.lines.length, 0)}
          />
        ) : null}
        <Pane
          scrolls={wide}
          className={styles.codePane}
          ref={codeRef}
          kind="code"
          label={step.blocks.length ? "The change" : "Figures"}
          head={step.blocks.length > 0}
        >
          {step.blocks.length ? (
            <div className={styles.paneHead} data-pane-head>
              {files.length > 1 ? <FilesMenu files={files} onChoose={chooseFile} /> : null}
              <span className={styles.paneCount}>
                {[
                  count(changed.length, "changed block"),
                  count(step.blocks.length - changed.length, "unchanged excerpt"),
                  files.length > 1 ? "" : count(files.length, "file"),
                  count(step.notes.length, "note"),
                ]
                  .filter(Boolean)
                  // on a phone the counts wrap between counts, never inside one ("58 / notes")
                  .map((c, i) => (
                    <Fragment key={c}>
                      {i ? " · " : null}
                      <span className={styles.paneCountPart}>{c}</span>
                    </Fragment>
                  ))}
              </span>
              {changed.length ? (
                <fieldset className={styles.viewSwitch}>
                  <legend className="visually-hidden">Diff layout</legend>
                  {VIEWS.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      aria-pressed={viewPref === v.id}
                      onClick={() => setViewPref(v.id)}
                      title={
                        v.id === "auto"
                          ? "Side by side where the lines fit, one column where they are long"
                          : undefined
                      }
                    >
                      {v.label}
                    </button>
                  ))}
                </fieldset>
              ) : null}
            </div>
          ) : null}
          <div
            className={styles.visual}
            ref={visualRef}
            style={wideMarks ? ({ "--mark-w-step": `${markRem}rem` } as CSSProperties) : undefined}
          >
            <span className={styles.probe} ref={probeRef} aria-hidden>
              0000000000
            </span>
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
              const here = activeBlock === b.key;
              const lit =
                highlight.lineIds.size && b.lines.some((l) => highlight.lineIds.has(l.id));
              const layout = layouts.get(b.key)!;
              const group = groups.get(b.key)!;
              return (
                <SplitDiff
                  key={b.key}
                  block={b}
                  notes={notes}
                  active={here ? note : null}
                  total={step.notes.length}
                  layout={layout}
                  group={group}
                  mounted={isMounted(b.key)}
                  force={forced.current.has(b.key)}
                  estimate={estimate(layout, group.first, lineH)}
                  onSelect={setNote}
                  onClose={closeNote}
                  focusToken={here ? focusToken : 0}
                  highlight={
                    lit
                      ? {
                          lineIds: highlight.lineIds,
                          reveal: b.key === revealIn ? highlight.reveal : 0,
                        }
                      : null
                  }
                  ask={here && note !== null ? noteAsk(notes.find((n) => n.n === note)!) : null}
                  observe={observe}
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
 * region must be reachable without a mouse. In one column the page scrolls,
 * and the panes are no Tab stops of their own.
 */
function Pane({
  className,
  kind,
  label,
  id,
  ref,
  head,
  scrolls,
  children,
}: {
  className: string | undefined;
  kind: "text" | "code";
  label: string;
  id?: string;
  ref?: React.Ref<HTMLElement>;
  head?: boolean;
  /** It scrolls on its own (the two-pane layout). */
  scrolls: boolean;
  children: React.ReactNode;
}) {
  return (
    <section
      className={className}
      id={id}
      ref={ref}
      data-pane={kind}
      data-headless={kind === "code" && !head ? "" : undefined}
      aria-label={label}
      // a scrollable region must be keyboard-reachable (WCAG 2.1.1)
      tabIndex={scrolls ? 0 : undefined}
    >
      {children}
    </section>
  );
}

/** A block's height before it is drawn: its header and its rows of code. */
function estimate(layout: BlockLayout, first: boolean, lineH: number): number {
  return headPx(first, layout.view === "split") + layout.rows * lineH + 2;
}

/**
 * The code pane's width before it is measured, from the layout in
 * StoryStepper.module.css — a good first guess spares a big step a second
 * render in another diff layout.
 */
function codePaneGuess(wide: boolean, split: number | null): number {
  if (typeof innerWidth !== "number") return 1000;
  const rem = 16;
  // the code pane's padding and a diff card's border
  if (!wide) return innerWidth - (innerWidth <= 600 ? 2 : 3) * rem - 2;
  const panes =
    typeof matchMedia === "function" && matchMedia(OUTLINE).matches
      ? innerWidth - OUTLINE_REM * rem
      : innerWidth;
  const text = split
    ? Math.min(Math.max(17 * rem, split * panes), 0.62 * panes)
    : Math.min(Math.max(20 * rem, 0.28 * innerWidth), 30 * rem);
  return panes - text - 0.75 * rem - (innerWidth >= 1800 ? 2.5 : 2) * rem - 2;
}

const count = (n: number, what: string) => (n ? `${n} ${what}${n === 1 ? "" : "s"}` : "");

const plain = (t: string) => richTextToPlain(t).replace(/\s+/g, " ").trim();
