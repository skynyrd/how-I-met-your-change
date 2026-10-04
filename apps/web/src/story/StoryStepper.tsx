import { describeSource, richTextToPlain } from "@himyc/schema";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import type { StoryModel } from "../data/model";
import { api } from "../data/source";
import { Diagram, Morph } from "../diagram/Diagram";
import { ExportMenu } from "../export/ExportMenu";
import { RichText } from "../richtext/RichText";
import { AskBox, type AskBoxHandle } from "./AskBox";
import { StoryContext } from "./context";
import { EVIDENCE, fmtDate, OtherChanges, PERSPECTIVE, Provenance, SevenAnswers } from "./parts";
import { SplitDiff } from "./SplitDiff";
import styles from "./StoryStepper.module.css";
import { buildSteps, type Note, type Step } from "./walkthrough";

/**
 * The story as a horizontal stepper (owner's direction, 2026-10-04): one step
 * at a time; code steps show the change as git-diff blocks with an ordered
 * walkthrough of notes on the after side. Next/previous walk the notes first,
 * then the steps.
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

  const go = useCallback(
    (i: number, n: "first" | "last" | null = "first") => {
      const next = Math.min(steps.length - 1, Math.max(0, i));
      const s = steps[next]!;
      setIndex(next);
      setNoteState(
        s.notes.length ? (n === "last" ? s.notes.length : n === "first" ? 1 : null) : null,
      );
      setFocusToken(0);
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
      if ((e.target as HTMLElement).closest("input, textarea, select, [contenteditable]")) return;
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
    stepperRef.current
      ?.querySelector('[aria-current="step"]')
      ?.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
  }, [index]);

  const ctx = {
    model,
    previewRef: () => {},
    focusRef: (refId: string) => {
      // a reference in the text: open the note anchored on its code, if any
      const r = model.resolve(refId);
      const ids = new Set(r?.lines.map((l) => l.id) ?? []);
      const hit = step.notes.find((n) => ids.has(n.lineId));
      if (hit) setNote(hit.n);
      else navigate(`${basePath}/diff#ref=${refId}`);
    },
    openInDiff: (refId: string) => navigate(`${basePath}/diff#ref=${refId}`),
    goToConcept: (conceptId: string) => {
      const i = steps.findIndex((s) => s.concept?.id === conceptId);
      if (i !== -1) go(i);
    },
    previewedRef: null,
  };

  return (
    <StoryContext.Provider value={ctx}>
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
            : index < steps.length - 1
              ? `Next: ${steps[index + 1]!.label} →`
              : "The end"}
        </button>
      </nav>
      <footer className={styles.colophon}>
        <Provenance model={model} />
        <p className={styles.keys}>
          <kbd>←</kbd> <kbd>→</kbd> notes and steps · <kbd>[</kbd> <kbd>]</kbd> steps · <kbd>d</kbd>{" "}
          diff
        </p>
      </footer>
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
      <p className={styles.dateline}>
        <span>{describeSource(s.source, { short: true }).split(/[#@ ]/)[0]}</span>
        <span>{kind}</span>
        {date ? <span>{fmtDate(date)}</span> : null}
        <span>{s.meta.authors.map((a) => a.name).join(", ")}</span>
        <span>
          {st.files} files · {st.storyFiles} in the story
        </span>
      </p>
      <h1 className={styles.headline}>
        <RichText text={s.headline} as="span" />
      </h1>
      <ExportMenu model={model} storyId={storyId} />
      {s.status !== "complete" || s.warnings.length ? (
        <p className={styles.notice} role="note">
          {s.status === "partial" ? (
            <strong>Parts of this story could not be written. </strong>
          ) : null}
          {s.warnings.map((w) => (
            <span key={w.code + w.message}>{w.message} </span>
          ))}
        </p>
      ) : null}
    </header>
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
}: {
  storyId: string | null;
  step: Step;
  note: number | null;
  setNote: (n: number | null) => void;
  focusToken: number;
  model: StoryModel;
  basePath: string;
}) {
  const navigate = useNavigate();
  const s = model.story;
  const [morph, setMorph] = useState<"before" | "after">("before");
  const [askNote, setAskNote] = useState<{ n: number; text: string } | null>(null);
  const askRef = useRef<AskBoxHandle>(null);
  const live = !!storyId && api.connected;
  const askAbout = (n: Note) => {
    setAskNote({ n: n.n, text: n.text });
    askRef.current?.focus();
  };
  const c = step.concept;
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
      <div className={styles.full}>
        <OtherChanges model={model} />
        <div className={styles.askOther}>{ask}</div>
      </div>
    );

  const text = (
    <div className={styles.text}>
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
        <ol className={styles.noteList} aria-label="Notes in this step">
          {step.notes.map((n) => (
            <li key={n.n} data-active={n.n === note || undefined}>
              <button type="button" onClick={() => setNote(n.n === note ? null : n.n)}>
                <span className={styles.noteNum}>{n.n}</span>
                <span>{firstSentence(n.text)}</span>
              </button>
            </li>
          ))}
        </ol>
      ) : null}
      {c?.bridge.learned ? (
        <p className={styles.learned}>
          <RichText text={c.bridge.learned} as="span" />
        </p>
      ) : null}
    </div>
  );

  const diagrams = [
    ...(step.kind === "problem" ? (s.problem?.body ?? []) : []),
    ...(step.kind === "solution" ? (s.solution?.body ?? []) : []),
    ...(c?.body ?? []),
  ].flatMap((b) => (b.type === "diagram" ? [b.diagram] : []));

  const visual = (
    <div className={styles.visual}>
      {step.kind === "solution" && s.solution?.beforeAfter ? (
        <Morph value={s.solution.beforeAfter} show={morph} onShow={setMorph} />
      ) : null}
      {step.kind === "synthesis" && s.synthesis ? (
        <>
          <Diagram spec={s.synthesis.flow} />
          <SevenAnswers />
        </>
      ) : null}
      {diagrams.map((d) => (
        <Diagram key={d.id} spec={d} />
      ))}
      {step.blocks.map((b) => (
        <SplitDiff
          key={b.key}
          block={b}
          notes={step.notes.filter((n) =>
            b.rows.some((r) => r.left?.id === n.lineId || r.right?.id === n.lineId),
          )}
          active={note}
          total={step.notes.length}
          onSelect={setNote}
          focusToken={focusToken}
          {...(live ? { onAsk: askAbout } : {})}
          onOpenDiff={() => navigate(`${basePath}/diff#file-${b.fileId}`)}
        />
      ))}
    </div>
  );

  return (
    <>
      <div className={styles.layout} data-has-code={step.blocks.length > 0 || undefined}>
        {text}
        {visual}
      </div>
      {ask}
    </>
  );
}

/** A plain first sentence for the note list (tokens dropped: no nested buttons). */
function firstSentence(t: string): string {
  const plain = richTextToPlain(t.split("\n")[0]!.replace(/\{\{(ref|claim|concept):[^}]+\}\}/g, ""))
    .replace(/\s+([.,;:])/g, "$1")
    .trim();
  const m = /^(.{20,140}?[.!?])(\s|$)/.exec(plain);
  return m ? m[1]! : plain.length > 140 ? `${plain.slice(0, 139)}…` : plain;
}
