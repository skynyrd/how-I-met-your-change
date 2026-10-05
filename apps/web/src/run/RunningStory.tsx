import {
  type ApiError,
  type EgressPreview,
  failureFacts,
  type JobEvent,
  modelLabel,
} from "@himyc/schema";
import { type ReactNode, useCallback, useEffect, useReducer, useState } from "react";
import { Link, useNavigate } from "react-router";
import { type ApiDataSource, ApiRequestError, errorText, type JobDetail } from "../data/source";
import { usePageTitle } from "../ui/hooks";
import { ModelsPanel, type SeenCall } from "./ModelsPanel";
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

type StepState = "pending" | "current" | "done" | "skipped" | "failed" | "stopped";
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
  storyId?: string;
  headline?: string;
  chapters: string[];
  warnings: string[];
  error?: ApiError;
  doneStoryId?: string;
  /** Every model call of the run, by name, in the order they started. */
  calls: Record<string, SeenCall>;
  callOrder: string[];
}

const initial = (): RunState => ({
  steps: Object.fromEntries(STAGES.map(([id]) => [id, { state: "pending", reads: [] }])),
  chapters: [],
  warnings: [],
  calls: {},
  callOrder: [],
});

type Action = JobEvent | { type: "consent-answered" };

/** How a run ended, when it didn't end with a story. */
export type Ending = "too-large" | "declined" | "stopped" | "failed";

export function endingOf(error: ApiError): Ending {
  if (error.code === "CHANGE_TOO_LARGE") return "too-large";
  if (error.code === "CANCELLED") return error.details?.declined ? "declined" : "stopped";
  return "failed";
}

/** Errors about the change itself (where it is, what it is): browsing finds another. */
const SOURCE_ERRORS = new Set([
  "INPUT_INVALID",
  "SOURCE_NOT_FOUND",
  "SOURCE_AUTH_REQUIRED",
  "GITHUB_APP_NOT_INSTALLED",
  "GITHUB_ERROR",
  "GIT_FAILED",
  "CHANGE_EMPTY",
]);

function reduce(s: RunState, e: Action): RunState {
  const now = Date.now();
  const patch = (id: string, p: Partial<Step>): RunState["steps"] => {
    const prev = s.steps[id] ?? { state: "pending", reads: [] };
    const next = { ...prev, ...p };
    if (next.state === "current" && !next.startedAt) next.startedAt = now;
    return { ...s.steps, [id]: next };
  };
  // the change has been read: nothing is current while the run waits (consent) or ends
  const sourceDone = (steps: RunState["steps"]) =>
    steps.source?.state === "current"
      ? { ...steps, source: { ...steps.source, state: "done" as const, endedAt: now } }
      : steps;
  switch (e.type) {
    case "source":
      return {
        ...s,
        steps: patch("source", {
          state: "current",
          summary: e.detail ? `${e.phase} ${e.detail}` : e.phase,
        }),
      };
    case "story-id":
      return { ...s, storyId: e.storyId };
    case "consent":
      return { ...s, steps: sourceDone(s.steps), consent: e.preview };
    case "consent-answered": {
      const { consent: _, ...rest } = s;
      return rest;
    }
    case "stage": {
      let steps = s.steps;
      if (e.status === "start") steps = sourceDone(steps);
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
    case "call":
      return {
        ...s,
        calls: { ...s.calls, [e.call.call]: { ...e.call, seenAt: now } },
        callOrder: s.calls[e.call.call] ? s.callOrder : [...s.callOrder, e.call.call],
      };
    case "partial":
      return { ...s, headline: e.headline, chapters: e.chapters };
    case "warning":
      return { ...s, warnings: [...s.warnings, e.message] };
    case "error": {
      // the stage that was running failed (or was stopped): no bar, no activity line
      const ending = endingOf(e.error);
      const steps = Object.fromEntries(
        Object.entries(s.steps).map(([id, st]) => {
          if (st.state !== "current") return [id, st];
          const { activity: _, summary: __, ...rest } = st;
          return [
            id,
            {
              ...rest,
              state: ending === "stopped" || ending === "declined" ? "stopped" : "failed",
              endedAt: now,
            } satisfies Step,
          ];
        }),
      );
      const { consent: _, ...rest } = s;
      return { ...rest, steps, error: e.error };
    }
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

/** "with Opus 5.5 · " — unless the live summary already names the model ("Opus 5.5 is thinking"). */
function withModel(st: Step): string {
  if (!st.model) return "";
  const label = modelLabel(st.model);
  return st.summary?.includes(label) ? "" : `with ${label} · `;
}

/** The repository folder of a local change, to browse it again. */
const repoPathOf = (job: JobDetail | null) =>
  job?.source && "repoPath" in job.source ? job.source.repoPath : undefined;

const newHref = (job: JobDetail | null) => {
  const path = repoPathOf(job);
  return path ? `/new?path=${encodeURIComponent(path)}` : "/new";
};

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
  const navigate = useNavigate();
  const [s, dispatch] = useReducer(reduce, undefined, initial);
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [mountedAt] = useState(() => Date.now());
  const [job, setJob] = useState<JobDetail | null>(null);
  /** The engine doesn't know this run (an earlier launch), or this page's link is stale. */
  const [lost, setLost] = useState<"gone" | "stale" | null>(null);
  const [retryError, setRetryError] = useState<string | null>(null);

  const lose = useCallback((e: unknown) => {
    if (e instanceof ApiRequestError && (e.status === 404 || e.status === 401)) {
      setLost(e.status === 404 ? "gone" : "stale");
      return true;
    }
    return false;
  }, []);

  useEffect(() => {
    const ac = new AbortController();
    api.follow(jobId, dispatch, ac.signal).catch((e: Error) => {
      if (ac.signal.aborted || lose(e)) return;
      dispatch({ type: "error", error: { code: "STREAM", message: e.message } });
    });
    return () => ac.abort();
  }, [api, jobId, lose]);

  // when it started (elapsed time is the run's, not this page's) and, once read, the change
  // biome-ignore lint/correctness/useExhaustiveDependencies: the story id arrives once the change is read
  useEffect(() => {
    let alive = true;
    api.job(jobId).then(
      (j) => alive && setJob(j),
      (e: unknown) => alive && lose(e),
    );
    return () => {
      alive = false;
    };
  }, [api, jobId, lose, s.storyId]);

  const running = !s.error && !s.doneStoryId && !s.consent && !lost;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running]);

  useEffect(() => {
    if (s.doneStoryId) onDone(s.doneStoryId);
  }, [s.doneStoryId, onDone]);

  // the run has ended (a declined consent keeps its buttons off until here): its own buttons work
  useEffect(() => {
    if (s.error) setBusy(false);
  }, [s.error]);

  const answer = async (accept: boolean) => {
    setBusy(true);
    setRetryError(null);
    try {
      await api.consent(jobId, accept);
    } catch (e) {
      if (!lose(e)) setRetryError(errorText(e));
      setBusy(false);
      return;
    }
    // Cancel: the preview stays (its buttons off) until the calm "Not sent" replaces
    // it, so no progress bar shows in between
    if (accept) {
      dispatch({ type: "consent-answered" });
      setBusy(false);
    }
  };

  const stop = () => {
    setStopping(true);
    api.cancel(jobId).catch(() => setStopping(false));
  };

  const retry = async (allowLarge?: boolean) => {
    setBusy(true);
    setRetryError(null);
    try {
      const next = await api.retry(jobId, allowLarge ? { allowLarge } : {});
      navigate(`/run/${next}`, {
        replace: true,
        state: { input: job?.change?.label ?? job?.input ?? input },
      });
    } catch (e) {
      setRetryError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const startedAt = job ? Date.parse(job.createdAt) || mountedAt : mountedAt;
  const pct = Math.round(overall(s, now) * 100);
  const silent = STAGES.map(([id]) => s.steps[id]!).find(
    (st) => st.state === "current" && st.activity === "silent",
  );
  const ending = s.error ? endingOf(s.error) : null;
  const change = job?.change ?? s.consent?.change;
  // the tab says what this run is doing, and to which change
  const named = s.headline
    ? stripTicks(s.headline)
    : (change?.subject ?? change?.label ?? input ?? job?.input ?? "a change");
  usePageTitle(
    lost === "gone"
      ? "An earlier run"
      : lost === "stale"
        ? "Reader link expired"
        : `${
            s.consent
              ? "Before sending"
              : ending === "too-large"
                ? "Waiting for your OK"
                : ending === "declined"
                  ? "Not sent"
                  : ending === "stopped"
                    ? "Stopped"
                    : ending
                      ? "Could not be told"
                      : "Telling"
          }: ${named}`,
  );

  if (lost)
    return (
      <main className={`page-frame ${styles.page}`} data-width="narrow">
        <p className="page-kicker">{lost === "gone" ? "An earlier run" : "Reader link expired"}</p>
        <h1 className="page-title">
          {lost === "gone"
            ? "This run belongs to an earlier launch of himyc."
            : "This page’s link is from an earlier launch of himyc."}
        </h1>
        <p className={styles.lede}>
          {lost === "gone" ? (
            "Finished stories are in your library."
          ) : (
            <>
              Run <code>pnpm himyc open</code> for a fresh one.
            </>
          )}
        </p>
        <Actions>
          <Link to="/" className={styles.primary}>
            ← Your stories
          </Link>
        </Actions>
      </main>
    );

  const kicker = s.consent
    ? "Before telling the story of"
    : ending === "too-large"
      ? "Waiting for your OK"
      : ending === "declined"
        ? "Not sent"
        : ending === "stopped"
          ? "Stopped"
          : ending
            ? "Could not be told"
            : "Telling the story of";

  const calls = s.callOrder.map((c) => s.calls[c]!);
  const panel =
    !s.consent && ending !== "declined" && (calls.length || job?.models?.length) ? (
      <ModelsPanel plan={job?.models} calls={calls} now={now} over={!running} />
    ) : null;

  return (
    <main
      className={`page-frame ${styles.page}`}
      data-width={panel ? "wide" : "narrow"}
      aria-busy={running}
    >
      <div className={panel ? styles.layout : undefined}>
        <div className={styles.main}>
          <p className="page-kicker">{kicker}</p>
          {s.headline ? (
            <h1 className="page-title">{stripTicks(s.headline)}</h1>
          ) : change ? (
            <h1 className="page-title">{change.subject ?? change.label}</h1>
          ) : (
            <h1 className={styles.inputTitle}>{input ?? job?.input ?? "a change"}</h1>
          )}
          {change ? (
            <p className={styles.change}>
              <code>{change.label}</code>
              {s.headline && change.subject && stripTicks(s.headline) !== change.subject ? (
                <span> · {change.subject}</span>
              ) : null}
            </p>
          ) : null}

          {s.consent ? (
            <Consent preview={s.consent} busy={busy} error={retryError} onAnswer={answer} />
          ) : ending ? null : (
            <div className={styles.overall}>
              <div className={styles.overallRow}>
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
                {running ? (
                  <button type="button" className={styles.stop} onClick={stop} disabled={stopping}>
                    {stopping ? "Stopping…" : "Stop"}
                  </button>
                ) : null}
              </div>
              <p className={styles.overallText}>
                {s.doneStoryId ? "Done" : `About ${pct}%`} · {secs(now - startedAt)}
              </p>
            </div>
          )}

          {s.error && ending ? (
            <EndingNote
              ending={ending}
              error={s.error}
              job={job}
              busy={busy}
              retryError={retryError}
              onRetry={retry}
            />
          ) : null}

          {silent ? (
            <section className={styles.silent} role="status">
              <h2>Claude Code is quiet</h2>
              <p>{silent.summary}</p>
              <p className={styles.hint}>
                It may still be thinking, or waiting on something it can't ask here. The diagnostics
                log for each call is in the <code>logs</code> folder of your data directory (
                <code>himyc doctor</code> shows where).
              </p>
            </section>
          ) : null}

          {ending === "declined" ? null : (
            <ol className={styles.stages} aria-label="Progress">
              {STAGES.map(([id, text]) => {
                const st = s.steps[id]!;
                const elapsed =
                  st.startedAt !== undefined ? (st.endedAt ?? now) - st.startedAt : undefined;
                const meta = stepMeta(st, elapsed);
                return (
                  <li key={id} data-state={st.state} data-activity={st.activity}>
                    <span className={styles.glyph} aria-hidden>
                      {GLYPH[st.state]}
                    </span>
                    <div className={styles.stepBody}>
                      <div className={styles.stepHead}>
                        <span className={styles.stageText}>
                          {text}
                          {/* said once: "done by Haiku 4.5" already names the state */}
                          {meta.startsWith(STATE_NAME[st.state]) ? null : (
                            <span className="visually-hidden">, {STATE_NAME[st.state]}</span>
                          )}
                        </span>
                        <span className={styles.stepMeta}>{meta}</span>
                      </div>
                      {st.state === "current" ? (
                        <div
                          className={styles.bar}
                          data-indeterminate={st.fraction === undefined || undefined}
                          aria-hidden
                        >
                          {/* not countable: the CSS slides a segment instead of a width */}
                          <span
                            style={
                              st.fraction === undefined
                                ? undefined
                                : { width: `${Math.round(st.fraction * 100)}%` }
                            }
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
                      {st.state === "current" && earlierReads(st).length ? (
                        <ul className={styles.reads}>
                          {earlierReads(st).map((r, i) => (
                            <li key={i}>{r}</li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}

          {s.chapters.length && !ending ? (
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
                <li>The big picture</li>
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
        </div>
        {panel}
      </div>
    </main>
  );
}

const GLYPH: Record<StepState, string> = {
  done: "✓",
  current: "",
  pending: "○",
  skipped: "–",
  failed: "✕",
  stopped: "–",
};

const STATE_NAME: Record<StepState, string> = {
  done: "done",
  current: "in progress",
  pending: "to come",
  skipped: "not needed",
  failed: "failed",
  stopped: "stopped",
};

function stepMeta(st: Step, elapsed: number | undefined): string {
  switch (st.state) {
    case "done":
      return `done${st.model ? ` by ${modelLabel(st.model)}` : ""}${elapsed !== undefined && elapsed > 900 ? ` · ${secs(elapsed)}` : ""}`;
    case "skipped":
      return "not needed";
    case "failed":
      return "failed";
    case "stopped":
      return "stopped";
    case "current":
      return `${withModel(st)}${st.fraction !== undefined ? `${Math.round(st.fraction * 100)}% · ` : ""}${secs(elapsed ?? 0)}`;
    default:
      return "";
  }
}

function Actions({ children }: { children: ReactNode }) {
  return <p className={styles.actions}>{children}</p>;
}

/** How a run ended without a story, and every way on from there. */
function EndingNote({
  ending,
  error,
  job,
  busy,
  retryError,
  onRetry,
}: {
  ending: Ending;
  error: ApiError;
  job: JobDetail | null;
  busy: boolean;
  retryError: string | null;
  onRetry: (allowLarge?: boolean) => void;
}) {
  // a run started in a terminal is started again there
  const canRetry = job?.retryable !== false;
  const home = (
    <Link to="/" className={styles.secondary}>
      ← Your stories
    </Link>
  );
  const again = canRetry ? (
    <button type="button" className={styles.primary} disabled={busy} onClick={() => onRetry()}>
      {busy ? "Starting…" : "Try again"}
    </button>
  ) : null;
  const after = (
    <>
      {retryError ? (
        <p className={styles.problem} role="alert">
          {retryError}
        </p>
      ) : null}
      {!canRetry ? (
        <p className={styles.small}>
          This run was started in a terminal; run the command there again.
        </p>
      ) : null}
    </>
  );

  if (ending === "too-large")
    return (
      <section className={styles.calm} aria-labelledby="ending-title" data-ending={ending}>
        <h2 id="ending-title">This change is big</h2>
        {/* the buttons say what the engine's hint says */}
        <p>{error.message}</p>
        <Actions>
          {canRetry ? (
            <button
              type="button"
              className={styles.primary}
              disabled={busy}
              onClick={() => onRetry(true)}
            >
              {busy ? "Starting…" : "Tell it anyway — takes longer and uses more of your plan"}
            </button>
          ) : null}
          <Link to={newHref(job)} className={styles.secondary}>
            Pick a smaller range
          </Link>
          {home}
        </Actions>
        {after}
      </section>
    );

  if (ending === "declined" || ending === "stopped")
    return (
      <section className={styles.calm} aria-labelledby="ending-title" data-ending={ending}>
        <h2 id="ending-title">
          {ending === "declined" ? "Not sent — nothing left this computer" : "Stopped by you"}
        </h2>
        <p>
          {ending === "declined"
            ? "No code was sent to a model. Try again to see what would be sent, or pick another change."
            : "Nothing more is sent. The stages that finished are kept, so trying again picks up from there."}
        </p>
        <Actions>
          {again}
          {home}
        </Actions>
        {after}
      </section>
    );

  return (
    <section className={styles.error} role="alert" aria-labelledby="ending-title">
      <h2 id="ending-title">The story could not be told</h2>
      <p>{error.message}</p>
      {failureFacts(error.details).length ? (
        <dl className={styles.facts}>
          {failureFacts(error.details).map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{k === "Log" || k === "Claude Code said" ? <code>{v}</code> : v}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {error.hint ? <p className={styles.hint}>{error.hint}</p> : null}
      <Actions>
        {again}
        {SOURCE_ERRORS.has(error.code) ? (
          <Link to={newHref(job)} className={styles.secondary}>
            Browse a repository
          </Link>
        ) : null}
        {home}
      </Actions>
      {after}
    </section>
  );
}

function Consent({
  preview,
  busy,
  error,
  onAnswer,
}: {
  preview: EgressPreview;
  busy: boolean;
  error: string | null;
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
        {preview.change ? (
          <>
            <dt>Change</dt>
            <dd>
              <code>{preview.change.label}</code>
              {preview.change.subject ? ` · ${preview.change.subject}` : ""}
            </dd>
          </>
        ) : null}
        <dt>Sent to</dt>
        <dd>
          {preview.models?.length ? (
            <ul className={styles.models}>
              {preview.models.map((m) => (
                <li key={m.role}>
                  <strong>{m.label}</strong>
                  {m.effort ? ` at ${m.effort} effort` : ""}{" "}
                  <span className={styles.role}>
                    {m.role === "sorting"
                      ? "for sorting the changes"
                      : "for the analysis and writing"}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          <span className={styles.via}>{preview.recipient}, through your Claude Code</span>
        </dd>
        <dt>Repository</dt>
        <dd>{preview.repo}</dd>
        <dt>Code included</dt>
        <dd>
          {plural(preview.files, "file")} · ~{preview.diffKb} KB of diff, plus surrounding code
        </dd>
        {preview.changedLines !== undefined ? (
          <>
            <dt>Size</dt>
            <dd>
              {plural(preview.changedLines, "changed line")} to read, mechanical changes set aside
              {preview.lineLimit && preview.changedLines > preview.lineLimit ? (
                <span className={styles.sizeNote}>
                  More than the {preview.lineLimit.toLocaleString("en")} stories work best with:
                  before any model reads it, you&rsquo;ll be asked whether to tell it anyway or pick
                  a smaller range.
                </span>
              ) : null}
            </dd>
          </>
        ) : null}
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
      {error ? (
        <p className={styles.problem} role="alert">
          {error}
        </p>
      ) : null}
      <p className={styles.small}>Once you send, you won’t be asked again for this repository.</p>
    </section>
  );
}

const plural = (n: number, w: string) => `${n.toLocaleString("en")} ${w}${n === 1 ? "" : "s"}`;
const stripTicks = (s: string) => s.replace(/`/g, "");

/** The last few reads, without the latest when it is the live summary (it is shown once). */
const earlierReads = (st: { reads: string[]; summary?: string | undefined }) =>
  (st.reads.at(-1) === st.summary ? st.reads.slice(0, -1) : st.reads).slice(-5);
