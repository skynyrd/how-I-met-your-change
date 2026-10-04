import { type ApiError, type EgressPreview, type JobEvent, modelLabel } from "@himyc/schema";
import { useEffect, useReducer, useState } from "react";
import type { ApiDataSource } from "../data/source";
import styles from "./RunningStory.module.css";

/** Stages as sentences (Epic 15 "waiting is part of the story"); same copy as the CLI. */
const STAGES: [id: string, text: string, weight: number][] = [
  ["source", "Reading the change", 0.04],
  ["pretriage", "Setting aside mechanical changes", 0.01],
  ["triage", "Reading every change and sorting what matters", 0.2],
  ["investigate", "Looking around the repository", 0.14],
  ["structure", "Finding the concepts and the order to teach them", 0.15],
  ["narrative", "Writing the problem and the solution", 0.15],
  ["present", "Writing each step", 0.22],
  ["synthesis", "Putting it all together", 0.08],
  ["assemble", "Checking every reference", 0.01],
];

type StepState = "pending" | "current" | "done" | "skipped" | "failed";
type Activity = Extract<JobEvent, { type: "progress" }>["activity"];

interface Step {
  state: StepState;
  detail?: string;
  summary?: string;
  fraction?: number;
  activity?: Activity;
  /** The model answering this stage, as Claude Code reported it. */
  model?: string;
  startedAt?: number;
  endedAt?: number;
  reads: string[];
}

interface RunState {
  steps: Record<string, Step>;
  consent?: EgressPreview;
  headline?: string;
  chapters: string[];
  warnings: string[];
  error?: ApiError;
  doneStoryId?: string;
}

const initial = (): RunState => ({
  steps: Object.fromEntries(STAGES.map(([id]) => [id, { state: "pending", reads: [] }])),
  chapters: [],
  warnings: [],
});

type Action = JobEvent | { type: "consent-answered" };

function reduce(s: RunState, e: Action): RunState {
  const now = Date.now();
  const patch = (id: string, p: Partial<Step>): RunState["steps"] => {
    const prev = s.steps[id] ?? { state: "pending", reads: [] };
    const next = { ...prev, ...p };
    if (next.state === "current" && !next.startedAt) next.startedAt = now;
    return { ...s.steps, [id]: next };
  };
  switch (e.type) {
    case "source":
      return {
        ...s,
        steps: patch("source", {
          state: "current",
          summary: e.detail ? `${e.phase} ${e.detail}` : e.phase,
        }),
      };
    case "consent":
      return { ...s, consent: e.preview };
    case "consent-answered": {
      const { consent: _, ...rest } = s;
      return rest;
    }
    case "stage": {
      let steps = s.steps;
      if (e.status === "start" && steps.source?.state === "current")
        steps = { ...steps, source: { ...steps.source, state: "done", endedAt: now } };
      const prev = steps[e.stage] ?? { state: "pending" as const, reads: [] };
      const state: StepState = e.status === "start" ? "current" : e.status;
      const ended = state !== "current";
      steps = {
        ...steps,
        [e.stage]: {
          ...prev,
          state,
          ...(e.detail ? { detail: e.detail } : {}),
          ...(state === "current" && !prev.startedAt ? { startedAt: now } : {}),
          ...(ended ? { endedAt: now, ...(state === "done" ? { fraction: 1 } : {}) } : {}),
        },
      };
      return { ...s, steps };
    }
    case "progress":
      return {
        ...s,
        steps: patch(e.stage, {
          summary: e.summary,
          ...(e.fraction !== undefined ? { fraction: e.fraction } : {}),
          ...(e.activity ? { activity: e.activity } : {}),
          ...(e.model ? { model: e.model } : {}),
        }),
      };
    case "tool":
      return {
        ...s,
        steps: patch(e.stage, { reads: [...(s.steps[e.stage]?.reads ?? []), e.summary] }),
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

/** An honest overall estimate: counted fractions where known, an easing guess elsewhere. */
function overall(s: RunState, now: number): number {
  let total = 0;
  for (const [id, , weight] of STAGES) {
    const st = s.steps[id]!;
    if (st.state === "done" || st.state === "skipped") total += weight;
    else if (st.state === "current") {
      const guess = 1 - Math.exp(-(now - (st.startedAt ?? now)) / 40_000);
      total += weight * (st.fraction ?? guess * 0.9);
    }
  }
  return Math.min(0.99, total);
}

const secs = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
};

/** Shown while the engine writes a story (Epic 09 "Progressive generation UX"). */
/** "with Opus 5.5 · " — unless the live summary already names the model ("Opus 5.5 is thinking"). */
function withModel(st: Step): string {
  if (!st.model) return "";
  const label = modelLabel(st.model);
  return st.summary?.includes(label) ? "" : `with ${label} · `;
}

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
  const [now, setNow] = useState(() => Date.now());
  const [startedAt] = useState(() => Date.now());

  useEffect(() => {
    const ac = new AbortController();
    api.follow(jobId, dispatch, ac.signal).catch((e: Error) => {
      if (!ac.signal.aborted)
        dispatch({ type: "error", error: { code: "STREAM", message: e.message } });
    });
    return () => ac.abort();
  }, [api, jobId]);

  const running = !s.error && !s.doneStoryId && !s.consent;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running]);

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

  const pct = Math.round(overall(s, now) * 100);
  const silent = STAGES.map(([id]) => s.steps[id]!).find(
    (st) => st.state === "current" && st.activity === "silent",
  );

  return (
    <main className={styles.page} aria-busy={running}>
      <p className={styles.kicker}>{s.error ? "Stopped" : "Telling the story of"}</p>
      {s.headline ? (
        <h1 className={styles.title}>{stripTicks(s.headline)}</h1>
      ) : (
        <h1 className={styles.inputTitle}>{input ?? "a change"}</h1>
      )}

      {s.consent ? (
        <Consent preview={s.consent} busy={busy} onAnswer={answer} />
      ) : (
        <div className={styles.overall}>
          <div
            className={styles.overallBar}
            role="progressbar"
            aria-label="Overall progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={s.doneStoryId ? 100 : pct}
          >
            <span style={{ width: `${s.doneStoryId ? 100 : pct}%` }} />
          </div>
          <p className={styles.overallText}>
            {s.doneStoryId ? "Done" : s.error ? "Stopped" : `About ${pct}%`} ·{" "}
            {secs(now - startedAt)}
          </p>
        </div>
      )}

      {silent ? (
        <section className={styles.silent} role="status">
          <h2>Claude Code is quiet</h2>
          <p>{silent.summary}</p>
          <p className={styles.hint}>
            It may still be thinking, or waiting on something it can't ask here. The diagnostics log
            for each call is in the <code>logs</code> folder of your data directory (
            <code>himyc doctor</code> shows where).
          </p>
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
          const st = s.steps[id]!;
          const elapsed =
            st.startedAt !== undefined ? (st.endedAt ?? now) - st.startedAt : undefined;
          return (
            <li key={id} data-state={st.state} data-activity={st.activity}>
              <div className={styles.stepHead}>
                <span className={styles.stageText}>{text}</span>
                <span className={styles.stepMeta}>
                  {st.state === "done"
                    ? `done${st.model ? ` by ${modelLabel(st.model)}` : ""}${elapsed !== undefined && elapsed > 900 ? ` · ${secs(elapsed)}` : ""}`
                    : st.state === "skipped"
                      ? "not needed"
                      : st.state === "failed"
                        ? "failed"
                        : st.state === "current"
                          ? `${withModel(st)}${st.fraction !== undefined ? `${Math.round(st.fraction * 100)}% · ` : ""}${secs(elapsed ?? 0)}`
                          : ""}
                </span>
              </div>
              {st.state === "current" ? (
                <div
                  className={styles.bar}
                  data-indeterminate={
                    (st.state === "current" && st.fraction === undefined) || undefined
                  }
                  aria-hidden
                >
                  <span
                    style={{
                      width: `${Math.round((st.fraction ?? 0) * 100)}%`,
                    }}
                  />
                </div>
              ) : null}
              {st.state === "current" && st.summary ? (
                <p className={styles.summary} aria-live="polite">
                  {st.summary}
                </p>
              ) : st.detail && st.state !== "pending" ? (
                <p className={styles.detail}>{st.detail}</p>
              ) : null}
              {st.state === "current" && st.reads.length ? (
                <ul className={styles.reads}>
                  {st.reads.slice(-5).map((r, i) => (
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

      {running ? (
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

function Consent({
  preview,
  busy,
  onAnswer,
}: {
  preview: EgressPreview;
  busy: boolean;
  onAnswer: (accept: boolean) => void;
}) {
  return (
    <section className={styles.consent} aria-labelledby="consent-title">
      <h2 id="consent-title" className={styles.consentTitle}>
        Before anything is sent
      </h2>
      <p className={styles.consentLede}>
        This story will send code to {preview.recipient} through your Claude Code. Nothing has been
        sent yet.
      </p>
      <dl className={styles.preview}>
        <dt>Repository</dt>
        <dd>{preview.repo}</dd>
        <dt>Code included</dt>
        <dd>
          {plural(preview.files, "file")} · ~{preview.diffKb} KB of diff, plus surrounding code
        </dd>
        <dt>Also included</dt>
        <dd>{preview.alsoIncluded.join(", ") || "nothing else"}</dd>
        <dt>Investigation</dt>
        <dd>
          {preview.investigation.enabled
            ? `The model may read up to ${preview.investigation.maxCalls} more files (read-only); they're listed afterwards.`
            : "Off (diff only)."}
        </dd>
        {preview.neverSent ? (
          <>
            <dt>Never sent</dt>
            <dd>{plural(preview.neverSent, "generated, lock, vendored or binary file")}</dd>
          </>
        ) : null}
        <dt>Billing</dt>
        <dd>{preview.billing}</dd>
        <dt>Data policy</dt>
        <dd>{preview.policy}</dd>
      </dl>
      <p className={styles.actions}>
        <button
          type="button"
          className={styles.primary}
          disabled={busy}
          onClick={() => onAnswer(true)}
        >
          Send and tell the story
        </button>
        <button
          type="button"
          className={styles.secondary}
          disabled={busy}
          onClick={() => onAnswer(false)}
        >
          Cancel
        </button>
      </p>
      <p className={styles.small}>Your answer is remembered for this repository.</p>
    </section>
  );
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const stripTicks = (s: string) => s.replace(/`/g, "");
