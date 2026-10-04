import { type ChangeStory, libraryRepo, richTextToPlain } from "@himyc/schema";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import type { StoryModel } from "../data/model";
import { ExportMenu } from "../export/ExportMenu";
import { RichText } from "../richtext/RichText";
import { useMedia } from "../ui/hooks";
import { StoryContext } from "./context";
import { fmtDate, Provenance } from "./parts";
import { usePref } from "./prefs";
import { parsePlace, storedPlace, storePlace, writePlace } from "./reader/place";
import { StepBody } from "./reader/StepBody";
import { motionAllowed, noteInView, scrolledAway, scrollerOf } from "./reader/scroll";
import { plainSentence } from "./reader/text";
import styles from "./StoryStepper.module.css";
import { buildSteps } from "./walkthrough";

/** Two panes that scroll on their own; below this the page is one column. */
export const WIDE = "(min-width: 1100px) and (min-height: 560px)";

const parseSwitch = (raw: string) => (raw === "on" || raw === "off" ? raw : null);

/**
 * The story as a horizontal stepper (owner's direction, 2026-10-04): one step
 * at a time. On wide screens a step fills the window as two panes that scroll
 * independently — the explanation and the code — with a divider between
 * them. Code steps show the change as git-diff blocks with a walkthrough of
 * numbered notes; next/previous walk the notes first, then the steps.
 *
 * The reader's place (step and note) is kept in the address (`#c-C1/7`) and
 * in this tab's session, so a reload, the Diff page and Back return to it.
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
  const stepIds = useMemo(() => steps.map((s) => s.id), [steps]);
  // the place: the address first, else where this tab last read the story
  const [start] = useState(() => {
    const place = parsePlace(location.hash, stepIds) ?? storedPlace(basePath, stepIds);
    const i = Math.max(0, place ? stepIds.indexOf(place.stepId) : 0);
    const total = steps[i]?.notes.length ?? 0;
    return { index: i, note: total ? Math.min(place?.note ?? 1, total) : null };
  });
  const [index, setIndex] = useState(start.index);
  const [note, setNoteState] = useState<number | null>(start.note);
  /** The note last opened in this step: a closed note keeps the reader's place. */
  const [last, setLast] = useState(start.note ?? 0);
  const [focusToken, setFocusToken] = useState(0);
  const [keys, setKeys] = usePref("himyc-keys", parseSwitch);
  const keysOn = keys !== "off";
  const step = steps[index]!;
  const stepperRef = useRef<HTMLOListElement>(null);
  const focusTitle = useRef(false);
  const wide = useMedia(WIDE);

  /** Opens a note (and brings it into view), or closes the open one. */
  const setNote = useCallback((n: number | null) => {
    setNoteState(n);
    if (n !== null) setLast(n);
    setFocusToken((t) => t + 1);
  }, []);

  /** Closes a note: the focus goes back to its marker (or its row in the notes list). */
  const closeNote = useCallback((n: number) => {
    setNoteState(null);
    requestAnimationFrame(() => {
      const main = document.querySelector("main[data-step]");
      const inList = document.activeElement?.closest("[data-note-list]");
      const marker = main?.querySelector<HTMLElement>(`[data-note="${n}"]`);
      const row = main?.querySelector<HTMLElement>(`[data-note-list] button[data-n="${n}"]`);
      const target = inList ? (row ?? marker) : (marker ?? row);
      target?.focus({ preventScroll: true });
    });
  }, []);

  const go = useCallback(
    (i: number, n: "first" | "last" | number | null = "first") => {
      const next = Math.min(steps.length - 1, Math.max(0, i));
      const s = steps[next]!;
      const total = s.notes.length;
      const open = total
        ? n === "last"
          ? total
          : n === "first"
            ? 1
            : typeof n === "number"
              ? Math.min(Math.max(1, n), total)
              : null
        : null;
      // the keyboard focus was in the step that goes away: it moves to the new title
      const active = document.activeElement;
      if (!active || active === document.body || active.closest("main[data-step]"))
        focusTitle.current = true;
      setIndex(next);
      setNoteState(open);
      setLast(open ?? 0);
      setFocusToken(0);
      if (document.scrollingElement && document.scrollingElement.scrollTop > 0)
        scrollTo({ top: 0, behavior: motionAllowed() ? "smooth" : "instant" });
    },
    [steps],
  );

  /** After the reader scrolled the code away from the last note: the note in view. */
  const noteFromScroll = useCallback(
    (dir: "forward" | "back") => {
      const main = document.querySelector<HTMLElement>("main[data-step]");
      const pane = main?.querySelector<HTMLElement>("[data-pane=code]");
      if (!main || !pane || !step.notes.length) return null;
      const scroller = scrollerOf(pane);
      if (!scrolledAway(scroller)) return null;
      const blockOf = new Map(step.notes.map((x) => [x.n, x.blockKey]));
      return noteInView(
        scroller,
        dir,
        step.notes.map((x) => x.n),
        (n) =>
          main.querySelector(`[data-note="${n}"]`) ??
          main.querySelector(`[data-block="${blockOf.get(n)}"]`),
      );
    },
    [step],
  );

  /** Next: the next note of this step (from where the reader is), else the next step. */
  const forward = useCallback(() => {
    const total = step.notes.length;
    const seen = noteFromScroll("forward");
    if (seen !== null && seen !== note) return setNote(seen);
    const from = note ?? last;
    if (total && from < total) setNote(from + 1);
    else if (index < steps.length - 1) go(index + 1);
  }, [note, last, step, index, steps.length, go, setNote, noteFromScroll]);
  const back = useCallback(() => {
    const seen = noteFromScroll("back");
    if (seen !== null && seen !== note) return setNote(seen);
    if (note !== null && note > 1) setNote(note - 1);
    else if (note === null && last >= 1) setNote(last);
    else if (index > 0) go(index - 1, "last");
  }, [note, last, index, go, setNote, noteFromScroll]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!keysOn || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target;
      if (
        t instanceof Element &&
        t.closest(
          "input, textarea, select, [contenteditable], [role=separator], [role=menu], [role=dialog], dialog",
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
      else if (e.key === "Escape" && note !== null) closeNote(note);
      else if (e.key === "d") navigate(`${basePath}/diff`, { state: { from: "story" } });
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [keysOn, forward, back, go, index, note, closeNote, navigate, basePath]);

  // the place follows every move (the address without a history entry, and this tab's session);
  // opening the page leaves its address as it came
  const moved = useRef(false);
  const address = useRef(`${location.pathname}${location.search}`);
  useEffect(() => {
    const place = { stepId: step.id, note: note ?? (last || null) };
    storePlace(basePath, place);
    if (!moved.current && index === start.index && (note ?? last) === (start.note ?? 0)) return;
    moved.current = true;
    writePlace(place, address.current);
  }, [step.id, index, note, last, basePath, start]);

  // a link to a step (`#other`, `#c-C2/3`) or Back/Forward within the story goes there
  const at = useRef({ index, note });
  at.current = { index, note };
  useEffect(() => {
    const onNav = () => {
      const p = parsePlace(location.hash, stepIds);
      if (!p) return;
      const i = stepIds.indexOf(p.stepId);
      if (i === at.current.index) {
        // another note of this step: open it and bring it into view, as → does
        const total = steps[i]!.notes.length;
        if (p.note !== null && p.note !== at.current.note && total)
          setNote(Math.min(Math.max(1, p.note), total));
        return;
      }
      go(i, p.note ?? "first");
    };
    addEventListener("hashchange", onNav);
    addEventListener("popstate", onNav);
    return () => {
      removeEventListener("hashchange", onNav);
      removeEventListener("popstate", onNav);
    };
  }, [stepIds, steps, go, setNote]);

  // a new step: the keyboard focus goes to its title when it was in the old one
  // biome-ignore lint/correctness/useExhaustiveDependencies: when the step changes
  useEffect(() => {
    if (!focusTitle.current) return;
    focusTitle.current = false;
    document.querySelector<HTMLElement>("main[data-step] h2")?.focus({ preventScroll: true });
  }, [index]);

  // keep the current step visible in the stepper, and fade the edges that hide steps
  const [edges, setEdges] = useState({ left: false, right: false });
  const updateEdges = useCallback(() => {
    const list = stepperRef.current;
    if (!list) return;
    const left = list.scrollLeft > 2;
    const right = list.scrollLeft + list.clientWidth < list.scrollWidth - 2;
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the step changes
  useEffect(() => {
    const list = stepperRef.current;
    const el = list?.querySelector('[aria-current="step"]')?.closest("li");
    if (el && list && list.scrollWidth > list.clientWidth) {
      const [r, lr] = [el.getBoundingClientRect(), list.getBoundingClientRect()];
      list.scrollBy({
        left: r.left - lr.left - (lr.width - r.width) / 2,
        behavior: motionAllowed() ? "smooth" : "instant",
      });
    }
    updateEdges();
  }, [index]);
  useEffect(() => {
    const list = stepperRef.current;
    if (!list) return;
    const ro = new ResizeObserver(updateEdges);
    ro.observe(list);
    return () => ro.disconnect();
  }, [updateEdges]);

  // references in the text: hovering marks their lines, clicking goes to them
  const [preview, setPreview] = useState<string | null>(null);
  const [follow, setFollow] = useState<{ refId: string; token: number } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new step starts clean
  useEffect(() => {
    setPreview(null);
    setFollow(null);
  }, [step.id]);
  const toDiff = useCallback(
    (refId: string) => navigate(`${basePath}/diff#ref=${refId}`, { state: { from: "story" } }),
    [navigate, basePath],
  );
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
      else toDiff(refId);
    },
    openInDiff: toDiff,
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

  // one polite announcement per move: the step when it changes, the note opened
  const open = note === null ? null : step.notes.find((n) => n.n === note);
  const notePath = open ? step.blocks.find((b) => b.key === open.blockKey)?.path : undefined;
  const noteMessage = open
    ? `Note ${open.n} of ${step.notes.length}${notePath ? `, ${notePath.slice(notePath.lastIndexOf("/") + 1)}` : ""}: ${plainSentence(open.text)}`
    : "";
  const stepMessage = `Step ${index + 1} of ${steps.length}: ${step.label}.`;
  const [announcement, setAnnouncement] = useState("");
  const said = useRef<{ index: number; stepPending: boolean } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: announced when the place changes
  useEffect(() => {
    if (!said.current) {
      said.current = { index, stepPending: false }; // opening the page says nothing
      return;
    }
    if (said.current.index !== index) said.current = { index, stepPending: true };
    const text = (said.current.stepPending ? `${stepMessage} ${noteMessage}` : noteMessage).trim();
    if (!text) return;
    const t = setTimeout(() => {
      if (said.current) said.current.stepPending = false;
      setAnnouncement(text);
    }, 250);
    return () => clearTimeout(t);
  }, [index, note]);

  const colophon = (
    <footer className={styles.colophon}>
      <Provenance model={model} />
      <p className={styles.keys}>
        {keysOn ? (
          <>
            <kbd>←</kbd> <kbd>→</kbd> notes and steps · <kbd>[</kbd> <kbd>]</kbd> steps ·{" "}
            <kbd>d</kbd> diff · <kbd>Esc</kbd> closes a note ·{" "}
          </>
        ) : null}
        <button
          type="button"
          className="control"
          aria-pressed={keysOn}
          onClick={() => setKeys(keysOn ? "off" : null)}
        >
          Keyboard shortcuts {keysOn ? "on" : "off"}
        </button>
      </p>
    </footer>
  );

  const total = step.notes.length;
  const nextLabel =
    note !== null && note < total
      ? "Next note →"
      : note === null && total && last < total
        ? last === 0
          ? "First note →"
          : `Note ${last + 1} →`
        : index < steps.length - 1
          ? `Next: ${steps[index + 1]!.label} →`
          : "The end";

  return (
    <StoryContext.Provider value={ctx}>
      <div className={styles.reader}>
        <button
          type="button"
          className={styles.skip}
          onClick={() => {
            const pager = document.getElementById("walkthrough");
            [...(pager?.querySelectorAll("button") ?? [])].find((b) => !b.disabled)?.focus();
          }}
        >
          Skip to the walkthrough controls
        </button>
        <Header model={model} storyId={storyId} wide={wide} />
        <nav
          className={styles.stepperWrap}
          aria-label="Steps"
          data-stuck="top"
          data-fade-left={edges.left || undefined}
          data-fade-right={edges.right || undefined}
        >
          <ol className={styles.stepper} ref={stepperRef} onScroll={updateEdges}>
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
            last={last}
            setNote={setNote}
            closeNote={closeNote}
            focusToken={focusToken}
            model={model}
            basePath={basePath}
            wide={wide}
            highlight={highlight}
            colophon={wide ? colophon : null}
          />
        </main>

        <nav className={styles.pager} aria-label="Walkthrough" id="walkthrough" data-stuck="bottom">
          <button type="button" onClick={back} disabled={index === 0 && (note ?? last) <= 1}>
            ← Previous
          </button>
          <span className={styles.position}>
            Step {index + 1} of {steps.length}
            {total && (note ?? last) ? ` · note ${note ?? last} of ${total}` : ""}
          </span>
          <button
            type="button"
            onClick={forward}
            disabled={index === steps.length - 1 && (note ?? last) >= total}
            className={styles.next}
          >
            {nextLabel}
          </button>
        </nav>
        <p className="visually-hidden" role="status" aria-live="polite">
          {announcement}
        </p>
      </div>
      {wide ? null : colophon}
    </StoryContext.Provider>
  );
}

/**
 * The story's title block: dateline and Export on one row, the headline
 * under it (one line in the two-pane layout; it opens in full on click or
 * focus). Not a banner landmark: the top bar is the page's one banner.
 */
function Header({
  model,
  storyId,
  wide,
}: {
  model: StoryModel;
  storyId: string | null;
  wide: boolean;
}) {
  const s = model.story;
  const st = model.stats;
  const repo = libraryRepo(s.source);
  const [full, setFull] = useState(false);
  const date = s.meta.mergedAt ?? s.meta.createdAt;
  const kind =
    s.source.kind === "github-pr"
      ? `pull request #${s.source.number}`
      : s.source.kind.includes("commit")
        ? "commit"
        : "range";
  return (
    <section className={styles.header} id="start" aria-label="About this change">
      <div className={styles.headTop}>
        <p className={styles.dateline}>
          <span className={styles.repo} title={repo.full}>
            {repo.name}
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
        <div className={styles.headActions} data-head-actions>
          <ExportMenu model={model} storyId={storyId} />
        </div>
      </div>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: focus already opens it */}
      <h1
        className={styles.headline}
        data-full={full || undefined}
        title={wide ? richTextToPlain(s.headline) : undefined}
        tabIndex={wide ? 0 : undefined}
        onClick={wide ? () => setFull((f) => !f) : undefined}
      >
        <RichText text={s.headline} as="span" />
      </h1>
      <StoryNotice story={s} />
    </section>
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

/** The diff lines a reference covers. */
const linesOfRef = (model: StoryModel, refId: string | null) =>
  new Set(refId ? (model.resolve(refId)?.lines.map((l) => l.id) ?? []) : []);
