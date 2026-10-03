import type { ApiError, EgressPreview, JobEvent } from "@himyc/schema";
import { useEffect, useReducer, useState } from "react";
import type { ApiDataSource } from "../data/source";
import styles from "./RunningStory.module.css";

/** Stages as sentences (Epic 15 "waiting is part of the story"); same copy as the CLI. */
const STAGES: [id: string, text: string][] = [
  ["source", "Reading the change"],
  ["pretriage", "Setting aside mechanical changes"],
  ["triage", "Reading every change and sorting what matters"],
  ["investigate", "Looking around the repository"],
  ["structure", "Finding the concepts and the order to teach them"],
  ["narrative", "Writing the problem and the solution"],
  ["present", "Writing each step"],
  ["synthesis", "Putting it all together"],
  ["assemble", "Checking every reference"],
];

type StageState = "pending" | "current" | "done" | "skipped" | "failed";

interface RunState {
  stages: Record<string, { state: StageState; detail?: string; reads: string[] }>;
  consent?: EgressPreview;
  headline?: string;
  chapters: string[];
  warnings: string[];
  error?: ApiError;
  doneStoryId?: string;
}

const initial = (): RunState => ({
  stages: Object.fromEntries(STAGES.map(([id]) => [id, { state: "pending", reads: [] }])),
  chapters: [],
  warnings: [],
});

function reduce(s: RunState, e: JobEvent | { type: "consent-answered" }): RunState {
  const stage = (id: string, patch: Partial<RunState["stages"][string]>) => ({
    ...s.stages,
    [id]: { ...(s.stages[id] ?? { state: "pending", reads: [] }), ...patch },
  });
  switch (e.type) {
    case "source":
      return {
        ...s,
        stages: stage("source", {
          state: "current",
          detail: e.detail ? `${e.phase} ${e.detail}` : e.phase,
        }),
      };
    case "consent":
      return { ...s, consent: e.preview };
    case "consent-answered": {
      const { consent: _, ...rest } = s;
      return rest;
    }
    case "stage": {
      const base =
        e.status === "start" ? stage("source", { state: "done", detail: undefined }) : s.stages;
      const state: StageState = e.status === "start" ? "current" : e.status;
      return {
        ...s,
        stages: {
          ...base,
          [e.stage]: {
            ...(base[e.stage] ?? { reads: [] }),
            state,
            ...(e.detail ? { detail: e.detail } : {}),
          },
        },
      };
    }
    case "tool":
      return {
        ...s,
        stages: stage(e.stage, { reads: [...(s.stages[e.stage]?.reads ?? []), e.summary] }),
      };
    case "partial":
      return { ...s, headline: e.headline, chapters: e.chapters };
    case "warning":
      return { ...s, warnings: [...s.warnings, e.message] };
    case "error":
      return { ...s, error: e.error };
    case "done":
      return { ...s, doneStoryId: e.storyId };
    default:
      return s;
  }
}

/** Shown while the engine writes a story (Epic 09 "Progressive generation UX"). */
export function RunningStory({
  api,
  jobId,
  input,
  onDone,
}: {
  api: ApiDataSource;
  jobId: string;
  input?: string;
  onDone: (storyId: string) => void;
}) {
  const [s, dispatch] = useReducer(reduce, undefined, initial);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const ac = new AbortController();
    api.follow(jobId, dispatch, ac.signal).catch((e: Error) => {
      if (!ac.signal.aborted)
        dispatch({ type: "error", error: { code: "STREAM", message: e.message } });
    });
    return () => ac.abort();
  }, [api, jobId]);

  useEffect(() => {
    if (s.doneStoryId) onDone(s.doneStoryId);
  }, [s.doneStoryId, onDone]);

  const answer = async (accept: boolean) => {
    setBusy(true);
    try {
      await api.consent(jobId, accept);
      dispatch({ type: "consent-answered" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className={styles.page} aria-busy={!s.error && !s.doneStoryId}>
      <p className={styles.kicker}>{s.error ? "Stopped" : "Telling the story of"}</p>
      {s.headline ? (
        <h1 className={styles.title}>{stripTicks(s.headline)}</h1>
      ) : (
        <h1 className={styles.inputTitle}>{input ?? "a change"}</h1>
      )}

      {s.consent ? (
        <section className={styles.consent} aria-labelledby="consent-title">
          <h2 id="consent-title" className={styles.consentTitle}>
            Before anything is sent
          </h2>
          <p className={styles.consentLede}>
            This story will send code to {s.consent.recipient} through your Claude Code. Nothing has
            been sent yet.
          </p>
          <dl className={styles.preview}>
            <dt>Repository</dt>
            <dd>{s.consent.repo}</dd>
            <dt>Code included</dt>
            <dd>
              {plural(s.consent.files, "file")} · ~{s.consent.diffKb} KB of diff, plus surrounding
              code
            </dd>
            <dt>Also included</dt>
            <dd>{s.consent.alsoIncluded.join(", ") || "nothing else"}</dd>
            <dt>Investigation</dt>
            <dd>
              {s.consent.investigation.enabled
                ? `The model may read up to ${s.consent.investigation.maxCalls} more files (read-only); they're listed afterwards.`
                : "Off (diff only)."}
            </dd>
            {s.consent.neverSent ? (
              <>
                <dt>Never sent</dt>
                <dd>{plural(s.consent.neverSent, "generated, lock, vendored or binary file")}</dd>
              </>
            ) : null}
            <dt>Billing</dt>
            <dd>{s.consent.billing}</dd>
            <dt>Data policy</dt>
            <dd>{s.consent.policy}</dd>
          </dl>
          <p className={styles.actions}>
            <button
              type="button"
              className={styles.primary}
              disabled={busy}
              onClick={() => answer(true)}
            >
              Send and tell the story
            </button>
            <button
              type="button"
              className={styles.secondary}
              disabled={busy}
              onClick={() => answer(false)}
            >
              Cancel
            </button>
          </p>
          <p className={styles.small}>Your answer is remembered for this repository.</p>
        </section>
      ) : null}

      {s.error ? (
        <section className={styles.error} role="alert">
          <h2>The story could not be told</h2>
          <p>{s.error.message}</p>
          {s.error.hint ? <p className={styles.hint}>{s.error.hint}</p> : null}
        </section>
      ) : null}

      <ol className={styles.stages} aria-label="Progress">
        {STAGES.map(([id, text]) => {
          const st = s.stages[id]!;
          return (
            <li key={id} data-state={st.state}>
              <span className={styles.stageText}>
                {text}
                {st.state === "skipped"
                  ? " — not needed"
                  : st.state === "failed"
                    ? " — failed"
                    : ""}
              </span>
              {st.detail && st.state !== "pending" ? (
                <span className={styles.detail}>{st.detail}</span>
              ) : null}
              {st.reads.length ? (
                <ul className={styles.reads}>
                  {st.reads.slice(-6).map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ol>

      {s.chapters.length ? (
        <section className={styles.coming} aria-labelledby="coming-title">
          <h2 id="coming-title" className={styles.comingTitle}>
            Chapters to come
          </h2>
          <ol>
            <li>The problem</li>
            <li>The solution</li>
            {s.chapters.map((c) => (
              <li key={c}>{c}</li>
            ))}
            <li>How it fits together</li>
          </ol>
        </section>
      ) : null}

      {s.warnings.length ? (
        <ul className={styles.warnings}>
          {s.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      ) : null}

      {!s.error && !s.consent && !s.doneStoryId ? (
        <p className={styles.footer}>
          <button
            type="button"
            className={styles.secondary}
            onClick={() => api.cancel(jobId).catch(() => {})}
          >
            Stop
          </button>
        </p>
      ) : null}
    </main>
  );
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const stripTicks = (s: string) => s.replace(/`/g, "");
