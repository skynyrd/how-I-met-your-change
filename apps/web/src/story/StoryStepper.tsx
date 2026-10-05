import { type ChangeStory, libraryRepo, richTextToPlain } from "@himyc/schema";
import { Badge, Button, Kbd } from "@mantine/core";
import {
  IconAlertTriangle,
  IconCalendar,
  IconFiles,
  IconFolder,
  IconGitCommit,
  IconGitCompare,
  IconGitPullRequest,
  IconStack2,
  IconUser,
} from "@tabler/icons-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import type { StoryModel } from "../data/model";
import { ExportMenu } from "../export/ExportMenu";
import { RichText } from "../richtext/RichText";
import { useMedia } from "../ui/hooks";
import { StoryContext } from "./context";
import { fmtDate, Provenance } from "./parts";
import { usePref } from "./prefs";
import { OUTLINE, WIDE } from "./reader/media";
import { parsePlace, storedPlace, storePlace, writePlace } from "./reader/place";
import { StepBody } from "./reader/StepBody";
import { motionAllowed, noteInView, scrolledAway, scrollerOf } from "./reader/scroll";
import { plainSentence } from "./reader/text";
import styles from "./StoryStepper.module.css";
import { buildSteps, type Step } from "./walkthrough";

const parseSwitch = (raw: string) => (raw === "on" || raw === "off" ? raw : null);

/**
 * The accent button in the app's contrast-checked accent (design/themes.ts):
 * its label keeps 4.5:1 in both schemes.
 */
const ACCENT_BUTTON = () => ({
  root: {
    "--button-bg": "var(--mark-ui)",
    "--button-hover": "color-mix(in srgb, var(--mark-ui) 86%, var(--ink))",
    "--button-color": "var(--on-mark-ui)",
    "--button-hover-color": "var(--on-mark-ui)",
  },
});

/**
 * The story reader (UI v2, DESIGN.md "Story reader"): a compact header, the
 * outline of the story's steps, and one step at a time. On wide screens the
 * outline is a sidebar and a step fills the rest of the window as two panes
 * that scroll independently — the explanation (with the pager at its foot)
 * and the code — with a divider between them. Narrower, the outline is a row
 * of steps that scrolls sideways and the page is one column. Code steps show
 * the change as diff blocks with a walkthrough of numbered notes;
 * next/previous walk the notes first, then the steps.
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
  const stripRef = useRef<HTMLOListElement>(null);
  /** Where the keyboard focus goes once a new step is drawn. */
  const focusAfter = useRef<"title" | "prev" | "next" | null>(null);
  const wide = useMedia(WIDE);
  const sidebar = useMedia(OUTLINE);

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
      // the keyboard focus was in the step that goes away: it moves to the new
      // title, or stays on the pager's button when the pager walked
      const active = document.activeElement;
      const pagerButton = active?.closest<HTMLElement>("#walkthrough [data-dir]");
      if (pagerButton) focusAfter.current = pagerButton.dataset.dir === "prev" ? "prev" : "next";
      else if (!active || active === document.body || active.closest("main[data-step]"))
        focusAfter.current = "title";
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

  // a new step: the keyboard focus goes to its title when it was in the old one,
  // or back to the pager's button that moved it
  // biome-ignore lint/correctness/useExhaustiveDependencies: when the step changes
  useEffect(() => {
    const to = focusAfter.current;
    focusAfter.current = null;
    if (!to) return;
    if (to === "title") {
      document.querySelector<HTMLElement>("main[data-step] h2")?.focus({ preventScroll: true });
      return;
    }
    const buttons = [
      ...document.querySelectorAll<HTMLButtonElement>("#walkthrough button[data-dir]"),
    ];
    const target =
      buttons.find((b) => b.dataset.dir === to && !b.disabled) ?? buttons.find((b) => !b.disabled);
    target?.focus({ preventScroll: true });
  }, [index]);

  // the row of steps (narrow windows): keep the current one visible, and fade the edges that hide steps
  const [edges, setEdges] = useState({ left: false, right: false });
  const updateEdges = useCallback(() => {
    const list = stripRef.current;
    if (!list) return setEdges((e) => (e.left || e.right ? { left: false, right: false } : e));
    const left = list.scrollLeft > 2;
    const right = list.scrollLeft + list.clientWidth < list.scrollWidth - 2;
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the step or the outline's form changes
  useEffect(() => {
    const list = stripRef.current;
    const el = list?.querySelector('[aria-current="step"]')?.closest("li");
    if (el && list && list.scrollWidth > list.clientWidth) {
      const [r, lr] = [el.getBoundingClientRect(), list.getBoundingClientRect()];
      list.scrollBy({
        left: r.left - lr.left - (lr.width - r.width) / 2,
        behavior: motionAllowed() ? "smooth" : "instant",
      });
    }
    updateEdges();
  }, [index, sidebar]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the row of steps comes and goes with the sidebar
  useEffect(() => {
    const list = stripRef.current;
    if (!list) return;
    const ro = new ResizeObserver(updateEdges);
    ro.observe(list);
    return () => ro.disconnect();
  }, [updateEdges, sidebar]);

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
          <span className={styles.keyList}>
            <span>
              <Kbd size="xs">←</Kbd> <Kbd size="xs">→</Kbd> notes and steps
            </span>
            <span>
              <Kbd size="xs">[</Kbd> <Kbd size="xs">]</Kbd> steps
            </span>
            <span>
              <Kbd size="xs">d</Kbd> diff
            </span>
            <span>
              <Kbd size="xs">Esc</Kbd> closes a note
            </span>
          </span>
        ) : null}
        <button
          type="button"
          className={styles.keysToggle}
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
  const pager = (
    <nav
      className={styles.pager}
      aria-label="Walkthrough"
      id="walkthrough"
      data-stuck={wide ? undefined : "bottom"}
    >
      <Button
        variant="default"
        size="sm"
        data-dir="prev"
        className={styles.prev}
        onClick={back}
        disabled={index === 0 && (note ?? last) <= 1}
      >
        ← Previous
      </Button>
      <span className={styles.position}>
        Step {index + 1} of {steps.length}
        {total && (note ?? last) ? ` · note ${note ?? last} of ${total}` : ""}
      </span>
      <Button
        size="sm"
        vars={ACCENT_BUTTON}
        data-dir="next"
        className={styles.next}
        classNames={{ inner: styles.nextInner, label: styles.nextLabel }}
        onClick={forward}
        disabled={index === steps.length - 1 && (note ?? last) >= total}
      >
        <span className={styles.nextText}>{nextLabel}</span>
      </Button>
    </nav>
  );

  return (
    <StoryContext.Provider value={ctx}>
      <div className={styles.reader} data-outline={sidebar ? "side" : "row"}>
        <button
          type="button"
          className={styles.skip}
          onClick={() => {
            const el = document.getElementById("walkthrough");
            [...(el?.querySelectorAll("button") ?? [])].find((b) => !b.disabled)?.focus();
          }}
        >
          Skip to the walkthrough controls
        </button>
        <Header model={model} storyId={storyId} wide={wide} />
        <div className={styles.workspace}>
          <Outline
            steps={steps}
            index={index}
            go={go}
            sidebar={sidebar}
            otherFiles={model.stats.otherFiles}
            stripRef={stripRef}
            onScroll={updateEdges}
            edges={edges}
          />
          <main className={styles.step} data-step={step.id} data-kind={step.kind} key={step.id}>
            <StepBody
              storyId={storyId}
              step={step}
              position={{ index, total: steps.length }}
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
              pager={wide ? pager : null}
            />
          </main>
        </div>
        {wide ? null : pager}
        <p className="visually-hidden" role="status" aria-live="polite">
          {announcement}
        </p>
      </div>
      {wide ? null : colophon}
    </StoryContext.Provider>
  );
}

/**
 * The story's steps. Wide: a sidebar listing every step with its number,
 * its whole title and its notes, the current one highlighted. Narrower: a
 * row of compact steps that scrolls sideways (its hidden ends fade).
 */
function Outline({
  steps,
  index,
  go,
  sidebar,
  otherFiles,
  stripRef,
  onScroll,
  edges,
}: {
  steps: Step[];
  index: number;
  go: (i: number) => void;
  sidebar: boolean;
  otherFiles: number;
  stripRef: React.RefObject<HTMLOListElement | null>;
  onScroll: () => void;
  edges: { left: boolean; right: boolean };
}) {
  const state = (i: number) => (i < index ? "done" : i === index ? "current" : "next");
  if (sidebar)
    return (
      <nav className={styles.outline} aria-label="Steps">
        <p className={styles.outlineTitle} aria-hidden>
          Outline
        </p>
        <ol className={styles.outlineList}>
          {steps.map((s, i) => {
            const meta =
              s.kind === "other"
                ? otherFiles
                  ? `${otherFiles} file${otherFiles === 1 ? "" : "s"}`
                  : ""
                : s.notes.length
                  ? `${s.notes.length} note${s.notes.length === 1 ? "" : "s"}`
                  : "";
            return (
              <li key={s.id} data-state={state(i)} data-kind={s.kind}>
                <button
                  type="button"
                  onClick={() => go(i)}
                  aria-current={i === index ? "step" : undefined}
                >
                  <StepMark step={s} />
                  <span className={styles.outlineText}>
                    <span className={styles.outlineLabel}>{outlineTitle(s)}</span>
                    {meta ? <span className={styles.outlineMeta}>{meta}</span> : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>
    );
  return (
    <nav
      className={styles.strip}
      aria-label="Steps"
      data-stuck="top"
      data-fade-left={edges.left || undefined}
      data-fade-right={edges.right || undefined}
    >
      <ol className={styles.stripList} ref={stripRef} onScroll={onScroll}>
        {steps.map((s, i) => (
          <li key={s.id} data-state={state(i)} data-kind={s.kind}>
            <button
              type="button"
              onClick={() => go(i)}
              aria-current={i === index ? "step" : undefined}
              title={s.title}
            >
              <StepMark step={s} />
              <span className={styles.stripLabel}>{s.label}</span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** A step's number in the outline ("Other changes", the appendix, has an icon). */
function StepMark({ step }: { step: Step }) {
  return (
    <span className={styles.stepNum} aria-hidden={step.numeral ? undefined : true}>
      {step.numeral ? Number(step.numeral) : <IconStack2 size={13} stroke={2} />}
    </span>
  );
}

/** The outline names concept steps by their whole title, the others by their role. */
const outlineTitle = (s: Step) => (s.kind === "concept" ? s.title : s.label);

/**
 * The story's title block: the change's facts as badges and meta text, and
 * Export, on one row; the headline under it (one line in the two-pane
 * layout; it opens in full on click or focus). Not a banner landmark: the top
 * bar is the page's one banner.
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
  const src = s.source;
  const pr = src.kind === "github-pr";
  const commit = !pr && src.kind.includes("commit");
  const kind =
    src.kind === "github-pr" ? `Pull request #${src.number}` : commit ? "Commit" : "Range";
  const KindIcon = pr ? IconGitPullRequest : commit ? IconGitCommit : IconGitCompare;
  return (
    <section className={styles.header} id="start" aria-label="About this change">
      <div className={styles.headTop}>
        <p className={styles.meta}>
          <Badge
            component="span"
            variant="default"
            className={styles.repo}
            classNames={{ label: styles.badgeLabel }}
            title={repo.full}
            leftSection={<IconFolder size={12} stroke={2} />}
          >
            {repo.name}
          </Badge>
          <Badge
            component="span"
            variant="default"
            className={styles.kind}
            leftSection={<KindIcon size={12} stroke={2} />}
          >
            {kind}
          </Badge>
          {date ? (
            <span className={styles.metaText}>
              <IconCalendar size={14} stroke={1.8} aria-hidden />
              {fmtDate(date)}
            </span>
          ) : null}
          {s.meta.authors.length ? (
            <span className={styles.metaText}>
              <IconUser size={14} stroke={1.8} aria-hidden />
              {s.meta.authors.map((a) => a.name).join(", ")}
            </span>
          ) : null}
          <span className={styles.metaText}>
            <IconFiles size={14} stroke={1.8} aria-hidden />
            {st.files} file{st.files === 1 ? "" : "s"}, {st.storyFiles} in the story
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
    <div
      className={styles.notice}
      data-partial={partial || undefined}
      role="note"
      aria-label="About this story"
    >
      <IconAlertTriangle size={16} stroke={1.8} className={styles.noticeIcon} aria-hidden />
      <div className={styles.noticeBody}>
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
    </div>
  );
}

/** The diff lines a reference covers. */
const linesOfRef = (model: StoryModel, refId: string | null) =>
  new Set(refId ? (model.resolve(refId)?.lines.map((l) => l.id) ?? []) : []);
