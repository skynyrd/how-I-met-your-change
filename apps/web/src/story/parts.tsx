import type { OtherChangeGroup } from "@himyc/schema";
import { Badge, Button } from "@mantine/core";
import { IconChevronDown } from "@tabler/icons-react";
import { useState } from "react";
import type { StoryModel } from "../data/model";
import { isOfflinePage } from "../data/source";
import { DiffFile } from "../diff/DiffFile";
import { RichText } from "../richtext/RichText";
import { useStory as useStoryModel } from "./context";
import styles from "./parts.module.css";
import { modelsLine } from "./provenance";

// Pieces of the story shared by the reader (Epic 09): the seven answers, the
// Other Changes list and the provenance line.

export const PERSPECTIVE: Record<string, string> = {
  "end-user": "What people using it experienced",
  developer: "What developers ran into",
  operator: "What operators ran into",
  system: "What the system did",
  unknown: "What the change addresses",
};

export const EVIDENCE: Record<string, string> = {
  "well-documented": "stated in the PR and linked issue",
  "partially-documented": "partly stated, partly inferred",
  undocumented: "not stated; inferred from the code",
};

/** Why a group of changes was set aside, as a short badge. */
const CATEGORY: Record<OtherChangeGroup["category"], string> = {
  formatting: "Formatting",
  imports: "Imports",
  rename: "Rename",
  generated: "Generated",
  lockfile: "Lockfile",
  snapshot: "Snapshot",
  vendored: "Vendored",
  binary: "Binary",
  boilerplate: "Boilerplate",
  repetitive: "Repetitive",
  "test-update": "Tests",
  "dependency-bump": "Dependencies",
  docs: "Docs",
  "minor-refactor": "Minor refactor",
  other: "Other",
};

export function SevenAnswers() {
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
                <span className={styles.pieceNum}>{ch ? Number(ch.numeral) : ""}</span>
                <span>{k.oneLiner}</span>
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
        {a.otherChanges}{" "}
        <a href="#other" className={styles.inlineLink}>
          See the list.
        </a>
      </>,
    ],
  ];
  return (
    <div className={styles.answers} data-step="fits:end">
      <div className={styles.answersHead}>
        <h3 className={styles.answersTitle}>In seven answers</h3>
        <Button
          variant="default"
          size="xs"
          aria-pressed={quiz}
          onClick={() => {
            setQuiz((q) => !q);
            setRevealed(new Set());
          }}
        >
          {quiz ? "Show all answers" : "Check yourself"}
        </Button>
      </div>
      <dl className={styles.qaList}>
        {rows.map(([q, ans], i) => {
          const hidden = quiz && !revealed.has(i);
          return (
            <div key={q} className={styles.qa}>
              <dt>
                <span className={styles.qaNum} aria-hidden>
                  {i + 1}
                </span>
                {q}
              </dt>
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

export function OtherChanges({ model }: { model: StoryModel }) {
  const groups = model.story.otherChanges;
  const [open, setOpen] = useState<string | null>(null);
  const st = model.stats;
  return (
    <section className={styles.appendix} id="other" aria-labelledby="other-title">
      <p className={styles.kicker}>Appendix</p>
      <h2 className={styles.appendixTitle} id="other-title" tabIndex={-1}>
        Other changes
      </h2>
      {groups.length === 0 ? (
        <p className={styles.appendixLede}>Everything in this change is part of the story.</p>
      ) : (
        <>
          <p className={styles.appendixLede}>
            Not part of the main story: {st.otherFiles} file{st.otherFiles === 1 ? "" : "s"},{" "}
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
              const paths = files
                .map((f) => model.bundle.inventory.files.find((x) => x.id === f)!.path)
                .join(", ");
              return (
                <li key={g.id} className={styles.ledgerRow} data-open={isOpen || undefined}>
                  <button
                    type="button"
                    className={styles.ledgerMain}
                    aria-expanded={isOpen}
                    onClick={() => setOpen(isOpen ? null : g.id)}
                  >
                    <span className={styles.ledgerTop}>
                      <Badge
                        component="span"
                        variant="default"
                        className={styles.category}
                        data-category={g.category}
                      >
                        {CATEGORY[g.category] ?? g.category}
                      </Badge>
                      <span className={styles.ledgerLabel}>{g.label}</span>
                      <span className={styles.ledgerStats}>
                        <span className={styles.plus}>+{g.stats.additions}</span>
                        <span className={styles.minus}>−{g.stats.deletions}</span>
                      </span>
                      <IconChevronDown
                        size={16}
                        stroke={1.8}
                        className={styles.ledgerToggle}
                        aria-hidden
                      />
                    </span>
                    <span className={styles.ledgerReason}>{g.reason}</span>
                    <span className={styles.ledgerFiles} title={paths}>
                      {paths}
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

export function Provenance({ model }: { model: StoryModel }) {
  const p = model.story.provenance;
  const calls = p.stages.filter((s) => !s.cached && s.runner !== "human").length;
  const runner = p.stages.find((s) => s.runner !== "human")?.runner;
  const extra = model.story.contextFiles.length;
  const models = modelsLine(p.stages);
  return (
    <p className={styles.provenance}>
      {runner === undefined
        ? "Written by hand as a reference story"
        : `Generated ${fmtDate(p.generatedAt)} with ${runner === "claude-code-cli" ? (isOfflinePage() ? "Claude Code" : "your Claude Code") : runner}`}
      {models ? ` · ${models}` : ""}
      {runner === undefined ? "" : ` · ${calls} model call${calls === 1 ? "" : "s"}`}
      {extra
        ? ` · the model read ${extra} unchanged file${extra === 1 ? "" : "s"} for context`
        : ""}
      {" · "}pipeline {p.pipelineVersion}
    </p>
  );
}

export function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString("en", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
