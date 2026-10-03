import type { Block } from "@himyc/schema";
import { describeSource } from "@himyc/schema";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import type { Chapter, StoryModel } from "../data/model";
import { DiffFile } from "../diff/DiffFile";
import { RichText } from "../richtext/RichText";
import { useActiveStep, useMedia } from "../ui/hooks";
import { StoryContext, useStory as useStoryModel } from "./context";
import { type ChapterPlan, type Frame, planChapter } from "./frames";
import { StageFrame } from "./Stage";
import styles from "./StoryPage.module.css";

const PERSPECTIVE: Record<string, string> = {
  "end-user": "What people using it experienced",
  developer: "What developers ran into",
  operator: "What operators ran into",
  system: "What the system did",
  unknown: "What the change addresses",
};

const EVIDENCE: Record<string, string> = {
  "well-documented": "stated in the PR and linked issue",
  "partially-documented": "partly stated, partly inferred",
  undocumented: "not stated; inferred from the code",
};

export function StoryPage({ model, basePath }: { model: StoryModel; basePath: string }) {
  const navigate = useNavigate();
  const wide = useMedia("(min-width: 1100px)");
  const plans = useMemo(
    () =>
      model.chapters
        .filter((c) => c.kind !== "title" && c.kind !== "other")
        .map((c) => planChapter(model, c)),
    [model],
  );
  const stepIds = useMemo(
    () =>
      plans.flatMap((p) => [
        `${p.chapter.id}:h`,
        ...p.blocks.map((_, i) => `${p.chapter.id}:${i}`),
        `${p.chapter.id}:end`,
      ]),
    [plans],
  );
  const active = useActiveStep(stepIds);
  const [previewedRef, previewRef] = useState<string | null>(null);
  const [pinned, setPinned] = useState<Frame | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: moving to another step releases a pinned reference
  useEffect(() => setPinned(null), [active]);

  const activeChapterId = active?.split(":")[0] ?? plans[0]?.chapter.id;
  const activePlan = plans.find((p) => p.chapter.id === activeChapterId) ?? plans[0];
  const activeFrame: Frame | null = (() => {
    if (pinned) return pinned;
    if (!activePlan || !active) return activePlan?.frames[0] ?? null;
    const part = active.split(":")[1];
    if (part === "h" || part === "end")
      return (
        activePlan.frames[
          part === "h" ? (activePlan.blockFrame[0] ?? 0) : (activePlan.blockFrame.at(-1) ?? 0)
        ] ?? null
      );
    return activePlan.frames[activePlan.blockFrame[Number(part)] ?? 0] ?? null;
  })();
  const frameKey = pinned
    ? `pin:${JSON.stringify(pinned)}`
    : `${activePlan?.chapter.id}:${active?.split(":")[1]}:${JSON.stringify(activeFrame).length}`;

  // Deep links: restore the initial fragment once, then keep the URL in step
  // with the chapter being read (D9 "URL ⇄ position").
  const restored = useRef(false);
  useEffect(() => {
    const id = location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView();
    const t = setTimeout(() => {
      restored.current = true;
    }, 400);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    if (!restored.current || !activeChapterId || scrollY < innerHeight * 0.5) return;
    history.replaceState(null, "", `#${activeChapterId}`);
  }, [activeChapterId]);

  const goToConcept = useCallback(
    (conceptId: string) => {
      const ch = model.chapterOfConcept(conceptId);
      if (ch)
        document.getElementById(ch.id)?.scrollIntoView({ behavior: "smooth", block: "start" });
    },
    [model],
  );
  const openInDiff = useCallback(
    (refId: string) => navigate(`${basePath}/diff#ref=${refId}`),
    [navigate, basePath],
  );
  const focusRef = useCallback(
    (refId: string) => {
      if (wide) setPinned({ kind: "code", refs: [refId] });
      else openInDiff(refId);
    },
    [wide, openInDiff],
  );

  useKeyboard(useCallback(() => navigate(`${basePath}/diff`), [navigate, basePath]));

  const ctx = { model, previewRef, focusRef, openInDiff, goToConcept, previewedRef };
  const readIndex = plans.findIndex((p) => p.chapter.id === activeChapterId);

  return (
    <StoryContext.Provider value={ctx}>
      <TitleCard model={model} />
      <div className={styles.layout} data-wide={wide || undefined}>
        <nav className={styles.rail} aria-label="Chapters">
          <ol>
            {plans.map((p, i) => (
              <li
                key={p.chapter.id}
                data-state={i < readIndex ? "read" : i === readIndex ? "current" : "unread"}
              >
                <a href={`#${p.chapter.id}`}>
                  <span className={styles.railNum}>{p.chapter.numeral}</span>
                  <span className={styles.railTitle}>
                    {p.chapter.kind === "concept" ? p.chapter.title : p.chapter.kicker}
                  </span>
                </a>
              </li>
            ))}
            <li data-state="appendix">
              <a href="#other">
                <span className={styles.railNum}>—</span>
                <span className={styles.railTitle}>Other changes</span>
              </a>
            </li>
          </ol>
        </nav>
        <main className={styles.article}>
          {plans.map((p) => (
            <ChapterView key={p.chapter.id} plan={p} inlineFrames={!wide} />
          ))}
        </main>
        {wide ? (
          <aside className={styles.stage} aria-label="Code and diagrams for the current step">
            <div className={styles.stageInner}>
              {activeFrame ? <StageFrame frame={activeFrame} frameKey={frameKey} /> : null}
            </div>
          </aside>
        ) : null}
      </div>
      <OtherChanges model={model} />
      <footer className={styles.colophon}>
        <Provenance model={model} />
      </footer>
    </StoryContext.Provider>
  );
}

function TitleCard({ model }: { model: StoryModel }) {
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
    <section className={styles.title} id="start" data-chapter="title">
      <p className={styles.dateline}>
        <span>{describeSource(s.source, { short: true }).split(/[#@ ]/)[0]}</span>
        <span>{kind}</span>
        {date ? (
          <span>
            {s.meta.mergedAt ? "merged " : ""}
            {fmtDate(date)}
          </span>
        ) : null}
        <span>{s.meta.authors.map((a) => a.name).join(", ")}</span>
      </p>
      <h1 className={styles.headline}>
        <RichText text={s.headline} as="span" />
      </h1>
      {s.meta.title && s.meta.title !== s.headline ? (
        <p className={styles.dek}>“{s.meta.title}”</p>
      ) : null}
      <p className={styles.measure}>
        {st.files} files changed. <strong>{st.storyFiles}</strong> tell the story
        {st.otherFiles ? (
          <>
            ; <a href="#other">{st.otherFiles} are set aside</a> as mechanical
          </>
        ) : null}
        .
      </p>
      {s.status !== "complete" || s.warnings.length ? (
        <div className={styles.notice} role="note">
          {s.status === "partial" ? (
            <strong>Parts of this story could not be written. </strong>
          ) : null}
          {s.warnings.map((w) => (
            <span key={w.code + w.message}>{w.message} </span>
          ))}
        </div>
      ) : null}
      <a className={styles.begin} href={`#${model.chapters[1]?.id ?? "other"}`}>
        Begin <span aria-hidden>↓</span>
      </a>
    </section>
  );
}

function ChapterView({ plan, inlineFrames }: { plan: ChapterPlan; inlineFrames: boolean }) {
  const { chapter } = plan;
  return (
    <section
      className={styles.chapter}
      id={chapter.id}
      data-kind={chapter.kind}
      aria-labelledby={`${chapter.id}-title`}
    >
      <header className={styles.chHead} data-step={`${chapter.id}:h`}>
        <div className={styles.numeral} aria-hidden>
          {chapter.numeral}
        </div>
        <p className={styles.kicker}>
          {chapter.kind === "concept" ? chapter.kicker || "Step" : chapter.kicker}
        </p>
        <h2 className={styles.chTitle} id={`${chapter.id}-title`}>
          {chapter.kind === "synthesis" ? (
            "The whole picture"
          ) : (
            <RichText text={chapter.title} as="span" />
          )}
        </h2>
        <ChapterLede chapter={chapter} />
      </header>
      {plan.blocks.map((b, i) => (
        <Fragment key={i}>
          <div className={styles.step} data-step={`${chapter.id}:${i}`}>
            <BlockView block={b} inline={inlineFrames} />
          </div>
          {inlineFrames &&
          (i === 0 || plan.blockFrame[i] !== plan.blockFrame[i - 1]) &&
          hasStageContent(plan.frames[plan.blockFrame[i]!]) ? (
            <div className={styles.inlineFrame}>
              <StageFrame
                frame={plan.frames[plan.blockFrame[i]!]!}
                frameKey={`${chapter.id}:${plan.blockFrame[i]}`}
              />
            </div>
          ) : null}
        </Fragment>
      ))}
      <ChapterEnd chapter={chapter} />
    </section>
  );
}

function hasStageContent(f: Frame | undefined): f is Frame {
  return !!f && f.kind !== "none";
}

function ChapterLede({ chapter }: { chapter: Chapter }) {
  const { model } = useStoryModel();
  const s = model.story;
  if (chapter.kind === "problem" && s.problem)
    return (
      <p className={styles.lede}>
        <span className={styles.ledeLabel}>{PERSPECTIVE[s.problem.perspective]}</span>
        <span className={styles.ledeSep} aria-hidden>
          ·
        </span>
        <span className={styles.ledeEvidence} data-evidence={s.problem.evidenceSummary}>
          {EVIDENCE[s.problem.evidenceSummary]}
        </span>
      </p>
    );
  if (chapter.kind === "concept" && chapter.concept)
    return (
      <p className={styles.thesis}>
        <RichText text={chapter.concept.thesis} as="span" />
      </p>
    );
  return null;
}

function BlockView({ block, inline }: { block: Block; inline: boolean }) {
  const { model, focusRef } = useStoryModel();
  switch (block.type) {
    case "prose":
      return <RichText text={block.text} className={styles.prose} />;
    case "aside":
      return (
        <aside className={styles.aside} data-tone={block.tone}>
          <RichText text={block.text} />
        </aside>
      );
    case "excerpt":
      if (inline) return null; // shown by the inline frame
      return (
        <p className={styles.pointer}>
          {block.refs.map((r) => (
            <button key={r} type="button" onClick={() => focusRef(r)} className={styles.pointerRef}>
              {model.resolve(r)?.path ?? r}
            </button>
          ))}
          <span aria-hidden className={styles.pointerArrow}>
            →
          </span>
          {block.caption ? <RichText text={block.caption} as="span" /> : null}
        </p>
      );
    case "diagram":
      if (inline) return null;
      return block.diagram.caption ? (
        <p className={styles.pointer}>
          <span className={styles.figLabel}>Figure</span>
          <RichText text={block.diagram.caption} as="span" />
          <span aria-hidden className={styles.pointerArrow}>
            →
          </span>
        </p>
      ) : null;
    case "before-after":
      return inline ? null : <p className={styles.pointer}>Before and after →</p>;
  }
}

function ChapterEnd({ chapter }: { chapter: Chapter }) {
  const { model, openInDiff } = useStoryModel();
  const s = model.story;
  if (chapter.kind === "problem" && s.problem)
    return (
      <div className={styles.end} data-step={`${chapter.id}:end`}>
        <p className={styles.whyLabel}>Who it affected</p>
        <RichText text={s.problem.affected} className={styles.why} />
      </div>
    );
  if (chapter.kind === "solution" && s.solution)
    return (
      <div className={styles.end} data-step={`${chapter.id}:end`}>
        <p className={styles.whyLabel}>Why it works</p>
        <RichText text={s.solution.whyItWorks} className={styles.why} />
      </div>
    );
  if (chapter.kind === "concept" && chapter.concept) {
    const c = chapter.concept;
    const supporting = c.supportingUnitIds
      .map((u) => ({
        u,
        cls: s.classification[u],
        unit: model.bundle.inventory.units.find((x) => x.id === u),
      }))
      .filter((x) => x.unit);
    const firstRef = (unitId: string) =>
      c.refs.find((r) => "unitId" in r.span && r.span.unitId === unitId)?.id ??
      c.refs.find((r) => r.role === "supporting")?.id;
    return (
      <div className={styles.end} data-step={`${chapter.id}:end`}>
        {c.why ? (
          <>
            <p className={styles.whyLabel}>Why this way</p>
            <RichText text={c.why} className={styles.why} />
          </>
        ) : null}
        {supporting.length ? (
          <div className={styles.supporting}>
            <p className={styles.whyLabel}>Also in this step</p>
            <ul>
              {supporting.map(({ u, cls, unit }) => {
                const path =
                  model.bundle.inventory.files.find((f) => f.id === unit!.fileId)?.path ?? "";
                const ref = firstRef(u);
                return (
                  <li key={u}>
                    <RichText text={cls?.summary ?? "Supporting change"} as="span" />{" "}
                    <button
                      type="button"
                      className={styles.supportingPath}
                      onClick={() => (ref ? openInDiff(ref) : undefined)}
                    >
                      {path.split("/").pop()}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
        <div className={styles.bridge}>
          {c.bridge.learned ? (
            <p className={styles.learned}>
              <RichText text={c.bridge.learned} as="span" />
            </p>
          ) : null}
          {c.bridge.next ? (
            <p className={styles.next}>
              <span aria-hidden className={styles.nextArrow}>
                →{" "}
              </span>
              <RichText text={c.bridge.next} as="span" />
            </p>
          ) : null}
        </div>
      </div>
    );
  }
  if (chapter.kind === "synthesis" && s.synthesis) return <SevenAnswers />;
  return <div data-step={`${chapter.id}:end`} />;
}

function SevenAnswers() {
  const { model, goToConcept } = useStoryModel();
  const a = model.story.synthesis!.answers;
  const [quiz, setQuiz] = useState(false);
  const [revealed, setRevealed] = useState<Set<number>>(new Set());
  const rows: [string, React.ReactNode][] = [
    ["What problem was solved?", a.problem],
    ["Who or what experienced it?", a.affected],
    ["What did the developers choose?", a.solution],
    ["Why does it work?", a.whyItWorks],
    [
      "What are the important pieces?",
      <ol key="k" className={styles.pieces}>
        {a.keyPieces.map((k) => {
          const ch = model.chapterOfConcept(k.conceptId);
          return (
            <li key={k.conceptId}>
              <button type="button" onClick={() => goToConcept(k.conceptId)}>
                <span className={styles.pieceNum}>{ch?.numeral}</span> {k.oneLiner}
              </button>
            </li>
          );
        })}
      </ol>,
    ],
    ["How do they connect?", a.connections],
    [
      "What else changed?",
      <>
        {a.otherChanges} <a href="#other">See the list.</a>
      </>,
    ],
  ];
  return (
    <div className={styles.answers} data-step="fits:end">
      <div className={styles.answersHead}>
        <p className={styles.whyLabel}>In seven answers</p>
        <button
          type="button"
          className={styles.quizToggle}
          aria-pressed={quiz}
          onClick={() => {
            setQuiz((q) => !q);
            setRevealed(new Set());
          }}
        >
          {quiz ? "Show all answers" : "Check yourself"}
        </button>
      </div>
      <dl>
        {rows.map(([q, ans], i) => {
          const hidden = quiz && !revealed.has(i);
          return (
            <div key={q} className={styles.qa}>
              <dt>{q}</dt>
              <dd data-hidden={hidden || undefined}>
                {hidden ? (
                  <button
                    type="button"
                    className={styles.reveal}
                    onClick={() => setRevealed((r) => new Set(r).add(i))}
                  >
                    Think about it, then reveal
                  </button>
                ) : typeof ans === "string" ? (
                  <RichText text={ans} as="span" />
                ) : (
                  ans
                )}
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}

function OtherChanges({ model }: { model: StoryModel }) {
  const groups = model.story.otherChanges;
  const [open, setOpen] = useState<string | null>(null);
  const st = model.stats;
  return (
    <section className={styles.appendix} id="other" aria-labelledby="other-title">
      <p className={styles.kicker}>Appendix</p>
      <h2 className={styles.appendixTitle} id="other-title">
        Other changes
      </h2>
      {groups.length === 0 ? (
        <p className={styles.appendixLede}>Everything in this change is part of the story.</p>
      ) : (
        <>
          <p className={styles.appendixLede}>
            Not part of the main story: {st.otherFiles} file{st.otherFiles === 1 ? "" : "s"} ·{" "}
            {st.otherLines} line
            {st.otherLines === 1 ? "" : "s"}. Each is listed with the reason it was set aside —
            nothing is hidden.
          </p>
          <ul className={styles.ledger} aria-label="Other changes">
            {groups.map((g) => {
              const files = [
                ...new Set(
                  g.unitIds.map(
                    (u) => model.bundle.inventory.units.find((x) => x.id === u)!.fileId,
                  ),
                ),
              ];
              const isOpen = open === g.id;
              return (
                <li key={g.id} className={styles.ledgerRow} data-open={isOpen || undefined}>
                  <button
                    type="button"
                    className={styles.ledgerMain}
                    aria-expanded={isOpen}
                    onClick={() => setOpen(isOpen ? null : g.id)}
                  >
                    <span className={styles.ledgerLabel}>{g.label}</span>
                    <span className={styles.ledgerReason}>{g.reason}</span>
                    <span className={styles.ledgerFiles}>
                      {files
                        .map((f) => model.bundle.inventory.files.find((x) => x.id === f)!.path)
                        .join(", ")}
                    </span>
                    <span className={styles.ledgerStats}>
                      <span className={styles.plus}>+{g.stats.additions}</span>{" "}
                      <span className={styles.minus}>−{g.stats.deletions}</span>
                    </span>
                    <span className={styles.ledgerToggle} aria-hidden>
                      {isOpen ? "Hide" : "Show"}
                    </span>
                  </button>
                  {isOpen ? (
                    <div className={styles.ledgerDiff}>
                      {files.map((f) => (
                        <DiffFile key={f} model={model} fileId={f} unitIds={g.unitIds} compact />
                      ))}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

function Provenance({ model }: { model: StoryModel }) {
  const p = model.story.provenance;
  const calls = p.stages.filter((s) => !s.cached && s.runner !== "human").length;
  const runner = p.stages.find((s) => s.runner !== "human")?.runner;
  const extra = model.story.contextFiles.length;
  return (
    <p className={styles.provenance}>
      {runner === undefined
        ? "Written by hand as a reference story."
        : `Generated ${fmtDate(p.generatedAt)} with ${runner === "claude-code-cli" ? "your Claude Code" : runner} · ${calls} model call${calls === 1 ? "" : "s"}`}
      {extra
        ? ` · the model read ${extra} unchanged file${extra === 1 ? "" : "s"} for context`
        : ""}
      {" · "}pipeline {p.pipelineVersion}
    </p>
  );
}

function useKeyboard(toDiff: () => void) {
  // while a smooth scroll is still running, repeated keys continue from its target
  const pending = useRef<{ el: HTMLElement; at: number } | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        (e.target as HTMLElement).closest("input, textarea, [contenteditable]")
      )
        return;
      const line = innerHeight * 0.4;
      const recent =
        pending.current && performance.now() - pending.current.at < 900 ? pending.current.el : null;
      const indexIn = (els: HTMLElement[]) =>
        recent && els.includes(recent)
          ? els.indexOf(recent)
          : els.findLastIndex((el) => el.getBoundingClientRect().top <= line + 2);
      const go = (el: HTMLElement | undefined, block: ScrollLogicalPosition) => {
        if (!el) return;
        pending.current = { el, at: performance.now() };
        el.scrollIntoView({ behavior: "smooth", block });
      };
      if (e.key === "j" || e.key === "k") {
        e.preventDefault();
        const steps = [...document.querySelectorAll<HTMLElement>("[data-step]")];
        const current = indexIn(steps);
        go(steps[e.key === "j" ? current + 1 : Math.max(0, current - 1)], "center");
      } else if (e.key === "]" || e.key === "[") {
        const chapters = [...document.querySelectorAll<HTMLElement>("section[id]")];
        const ci = indexIn(chapters);
        go(chapters[e.key === "]" ? ci + 1 : Math.max(0, ci - 1)], "start");
      } else if (e.key === "d") {
        toDiff();
      } else if (e.key === "o") {
        go(document.getElementById("other") ?? undefined, "start");
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [toDiff]);
}

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString("en", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
