import {
  type ApiError,
  type EgressPreview,
  failureFacts,
  type JobEvent,
  modelLabel,
  sentToText,
} from "@himyc/schema";
import {
  Alert,
  Badge,
  Button,
  Card,
  Code,
  Group,
  Loader,
  Progress,
  Stack,
  Table,
  Text,
  Timeline,
  Title,
} from "@mantine/core";
import {
  IconAlertCircle,
  IconAlertTriangle,
  IconArrowLeft,
  IconCheck,
  IconClockPause,
  IconFolderOpen,
  IconInfoCircle,
  IconMinus,
  IconPlayerStopFilled,
  IconRefresh,
  IconSend,
  IconX,
} from "@tabler/icons-react";
import { type ReactNode, useCallback, useEffect, useReducer, useState } from "react";
import { Link, useNavigate } from "react-router";
import { type ApiDataSource, ApiRequestError, errorText, type JobDetail } from "../data/source";
import { usePageTitle } from "../ui/hooks";
import { PageHeader } from "../ui/PageHeader";
import { BigRepoDialog } from "./LocalCopy";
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
export type Ending = "too-large" | "repo-too-large" | "declined" | "stopped" | "failed";

export function endingOf(error: ApiError): Ending {
  if (error.code === "CHANGE_TOO_LARGE") return "too-large";
  if (error.code === "REPO_TOO_LARGE") return "repo-too-large";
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

/** Mantine's Timeline draws `div`s; the stages stay an ordered list (`list "Progress"`, `li[data-state]`). */
const as = (component: "ol" | "li") => ({ component }) as unknown as Record<string, never>;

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
  const [asking, setAsking] = useState(false);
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

  const retry = async (opts: { allowLarge?: boolean; cloneLarge?: boolean } = {}) => {
    setBusy(true);
    setRetryError(null);
    try {
      const next = await api.retry(jobId, opts);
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
  // a repository too big to clone asks at once, in a dialog (the note stays to ask again)
  useEffect(() => {
    if (ending === "repo-too-large") setAsking(true);
  }, [ending]);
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
      <main className={styles.page} data-width="narrow">
        <PageHeader
          kicker={lost === "gone" ? "An earlier run" : "Reader link expired"}
          title={
            lost === "gone"
              ? "This run belongs to an earlier launch of himyc."
              : "This page’s link is from an earlier launch of himyc."
          }
        />
        <Alert
          data-tone="gray"
          role="note"
          icon={<IconInfoCircle size={18} stroke={1.8} />}
          classNames={alertClasses}
        >
          <Stack gap="md" align="flex-start">
            <Text size="sm">
              {lost === "gone" ? (
                "Finished stories are in your library."
              ) : (
                <>
                  Run <Code>pnpm himyc open</Code> for a fresh one.
                </>
              )}
            </Text>
            <HomeButton primary />
          </Stack>
        </Alert>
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
            : s.doneStoryId
              ? "Told"
              : "Telling the story of";

  const title = s.headline ? (
    stripTicks(s.headline)
  ) : change ? (
    (change.subject ?? change.label)
  ) : (
    <span className={styles.inputTitle}>{input ?? job?.input ?? "a change"}</span>
  );
  // the change, by its label; its subject too when the headline says something else
  const changeLine = change ? (
    <>
      <Code className={styles.changeLabel}>{change.label}</Code>
      {s.headline && change.subject && stripTicks(s.headline) !== change.subject ? (
        <span> · {change.subject}</span>
      ) : null}
    </>
  ) : undefined;

  const calls = s.callOrder.map((c) => s.calls[c]!);
  const panel =
    !s.consent && ending !== "declined" && (calls.length || job?.models?.length) ? (
      <ModelsPanel plan={job?.models} calls={calls} now={now} over={!running} />
    ) : null;
  const current = STAGES.find(([id]) => s.steps[id]!.state === "current");

  return (
    <main className={styles.page} data-width={panel ? "wide" : "narrow"} aria-busy={running}>
      <PageHeader kicker={kicker} title={title} description={changeLine} />
      <div className={panel ? styles.layout : styles.single}>
        <div className={styles.main}>
          {s.consent ? (
            <Consent preview={s.consent} busy={busy} error={retryError} onAnswer={answer} />
          ) : ending ? null : (
            <Card className={styles.overall}>
              <Group justify="space-between" align="baseline" gap="xs" wrap="wrap" mb="sm">
                <Text fw={600} size="md">
                  {s.doneStoryId ? "Opening the story" : current ? current[1] : "Starting"}
                </Text>
                <Text size="sm" c="dimmed" className={styles.num}>
                  {s.doneStoryId ? "Done" : `About ${pct}%`} · {secs(now - startedAt)}
                </Text>
              </Group>
              <Group gap="md" wrap="nowrap" align="center">
                <Progress.Root
                  className={styles.overallBar}
                  size="md"
                  role="progressbar"
                  aria-label="Overall progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={s.doneStoryId ? 100 : pct}
                >
                  <Progress.Section value={s.doneStoryId ? 100 : pct} withAria={false} />
                </Progress.Root>
                {running ? (
                  <Button
                    variant="default"
                    size="xs"
                    onClick={stop}
                    disabled={stopping}
                    leftSection={
                      <IconPlayerStopFilled size={12} className={styles.stopIcon} aria-hidden />
                    }
                  >
                    {stopping ? "Stopping…" : "Stop"}
                  </Button>
                ) : null}
              </Group>
            </Card>
          )}

          {s.error && ending ? (
            <EndingNote
              ending={ending}
              error={s.error}
              job={job}
              busy={busy}
              retryError={retryError}
              onRetry={retry}
              onChoose={() => setAsking(true)}
            />
          ) : null}
          {ending === "repo-too-large" && s.error ? (
            <BigRepoDialog
              api={api}
              opened={asking}
              onClose={() => setAsking(false)}
              source={job?.source}
              label={job?.change?.label ?? job?.input ?? input ?? ""}
              repo={`${s.error.details?.owner ?? ""}/${s.error.details?.repo ?? ""}`}
              sizeKb={
                typeof s.error.details?.sizeKb === "number" ? s.error.details.sizeKb : undefined
              }
              busy={busy}
              onClone={() => retry({ cloneLarge: true })}
              onStarted={(next) =>
                navigate(`/run/${next}`, {
                  replace: true,
                  state: { input: job?.change?.label ?? job?.input ?? input },
                })
              }
            />
          ) : null}

          {silent ? (
            <Alert
              data-tone="yellow"
              role="status"
              title="Claude Code is quiet"
              icon={<IconClockPause size={18} stroke={1.8} />}
              classNames={alertClasses}
            >
              <Stack gap={6}>
                {silent.summary ? <Text size="sm">{silent.summary}</Text> : null}
                <Text size="sm" c="dimmed">
                  It may still be thinking, or waiting on something it can't ask here. The
                  diagnostics log for each call is in the <Code>logs</Code> folder of your data
                  directory (<Code>himyc doctor</Code> shows where).
                </Text>
              </Stack>
            </Alert>
          ) : null}

          {ending === "declined" || s.consent ? null : (
            <Card component="section" aria-labelledby="stages-title">
              <Title order={2} id="stages-title" className={styles.cardTitle}>
                Stages
              </Title>
              <Stages steps={s.steps} now={now} />
            </Card>
          )}

          {s.chapters.length && !ending ? (
            <Card component="section" aria-labelledby="coming-title">
              <Title order={2} id="coming-title" className={styles.cardTitle}>
                Chapters to come
              </Title>
              <ol className={styles.chapters}>
                {["The problem", "The solution", ...s.chapters, "The big picture"].map((c, i) => (
                  <li key={`${i}-${c}`}>
                    <span className={styles.chapterNo} aria-hidden>
                      {i + 1}
                    </span>
                    <span>{c}</span>
                  </li>
                ))}
              </ol>
            </Card>
          ) : null}

          {s.warnings.length ? (
            <Alert
              data-tone="yellow"
              role="note"
              title="Worth knowing"
              icon={<IconAlertTriangle size={18} stroke={1.8} />}
              classNames={alertClasses}
            >
              <ul className={styles.warnings}>
                {s.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </Alert>
          ) : null}
        </div>
        {panel}
      </div>
    </main>
  );
}

const alertClasses = {
  root: styles.alert,
  icon: styles.alertIcon,
  title: styles.alertTitle,
  message: styles.alertMessage,
};

/** The stages as a timeline: done, the one answering now (with what it reads), the rest to come. */
function Stages({ steps, now }: { steps: RunState["steps"]; now: number }) {
  return (
    <Timeline
      {...as("ol")}
      aria-label="Progress"
      active={-1}
      bulletSize={24}
      lineWidth={2}
      classNames={{
        root: styles.timeline,
        item: styles.item,
        itemBullet: styles.bullet,
        itemTitle: styles.itemTitle,
        itemContent: styles.itemContent,
      }}
    >
      {STAGES.map(([id, text]) => {
        const st = steps[id]!;
        const elapsed = st.startedAt !== undefined ? (st.endedAt ?? now) - st.startedAt : undefined;
        const meta = stepMeta(st, elapsed);
        const reads = st.state === "current" ? earlierReads(st) : [];
        return (
          <Timeline.Item
            {...as("li")}
            key={id}
            data-state={st.state}
            data-activity={st.activity}
            bullet={<Bullet state={st.state} />}
            title={
              <>
                <span className={styles.stageText}>
                  {text}
                  {/* said once: "done by Opus 5.5" already names the state */}
                  {meta.startsWith(STATE_NAME[st.state]) ? null : (
                    <span className="visually-hidden">, {STATE_NAME[st.state]}</span>
                  )}
                </span>
                {meta ? <span className={styles.stepMeta}>{meta}</span> : null}
              </>
            }
          >
            {st.state === "current" && st.fraction !== undefined ? (
              <Progress
                value={Math.round(st.fraction * 100)}
                size={4}
                className={styles.stageBar}
                aria-hidden
              />
            ) : null}
            {st.state === "current" && st.summary ? (
              <Text size="sm" className={styles.summary} aria-live="polite">
                {st.summary}
              </Text>
            ) : st.detail && st.state !== "pending" ? (
              <Text size="xs" c="dimmed" className={styles.detail}>
                {st.detail}
              </Text>
            ) : null}
            {reads.length ? (
              <Group component="ul" gap={6} className={styles.reads} aria-label="Read just before">
                {reads.map((r, i) => (
                  <Badge
                    key={`${i}-${r}`}
                    component="li"
                    color="gray"
                    variant="light"
                    size="md"
                    className={styles.read}
                  >
                    {r}
                  </Badge>
                ))}
              </Group>
            ) : null}
          </Timeline.Item>
        );
      })}
    </Timeline>
  );
}

function Bullet({ state }: { state: StepState }) {
  const icon =
    state === "done" ? (
      <IconCheck size={14} stroke={2.6} />
    ) : state === "failed" ? (
      <IconX size={14} stroke={2.6} />
    ) : state === "skipped" || state === "stopped" ? (
      <IconMinus size={14} stroke={2.4} />
    ) : state === "current" ? (
      <Loader size={12} color="var(--mantine-primary-color-filled)" />
    ) : null;
  return icon ? <span aria-hidden>{icon}</span> : null;
}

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

function HomeButton({ primary }: { primary?: boolean }) {
  return (
    <Button
      component={Link}
      to="/"
      variant={primary ? "filled" : "subtle"}
      leftSection={<IconArrowLeft size={16} stroke={1.8} aria-hidden />}
    >
      Your stories
    </Button>
  );
}

/** How a run ended without a story, and every way on from there. */
function EndingNote({
  ending,
  error,
  job,
  busy,
  retryError,
  onRetry,
  onChoose,
}: {
  ending: Ending;
  error: ApiError;
  job: JobDetail | null;
  busy: boolean;
  retryError: string | null;
  onRetry: (opts?: { allowLarge?: boolean; cloneLarge?: boolean }) => void;
  /** Opens the question of a repository too big to clone. */
  onChoose: () => void;
}) {
  // a run started in a terminal is started again there
  const canRetry = job?.retryable !== false;
  const again = canRetry ? (
    <Button
      disabled={busy}
      onClick={() => onRetry()}
      leftSection={<IconRefresh size={16} stroke={1.8} aria-hidden />}
    >
      {busy ? "Starting…" : "Try again"}
    </Button>
  ) : null;
  const after = (
    <>
      {retryError ? (
        <Text size="sm" className={styles.problem} role="alert">
          {retryError}
        </Text>
      ) : null}
      {!canRetry ? (
        <Text size="xs" c="dimmed">
          This run was started in a terminal; run the command there again.
        </Text>
      ) : null}
    </>
  );
  const heading = (text: string) => (
    <Title order={2} className={styles.endingTitle}>
      {text}
    </Title>
  );

  if (ending === "too-large")
    return (
      <Alert
        data-tone="yellow"
        role="region"
        data-ending={ending}
        title={heading("This change is big")}
        icon={<IconAlertTriangle size={20} stroke={1.8} />}
        classNames={alertClasses}
      >
        <Stack gap="md">
          {/* the buttons say what the engine's hint says */}
          <Text size="sm">{error.message}</Text>
          <Group gap="sm">
            {canRetry ? (
              <Button
                disabled={busy}
                onClick={() => onRetry({ allowLarge: true })}
                classNames={{ root: styles.wrapRoot, label: styles.wrapLabel }}
              >
                {busy ? "Starting…" : "Tell it anyway — takes longer and uses more of your plan"}
              </Button>
            ) : null}
            <Button
              component={Link}
              to={newHref(job)}
              variant="default"
              leftSection={<IconFolderOpen size={16} stroke={1.8} aria-hidden />}
            >
              Pick a smaller range
            </Button>
            <HomeButton />
          </Group>
          {after}
        </Stack>
      </Alert>
    );

  if (ending === "repo-too-large")
    return (
      <Alert
        data-tone="yellow"
        role="region"
        data-ending={ending}
        title={heading("This repository is big")}
        icon={<IconAlertTriangle size={20} stroke={1.8} />}
        classNames={alertClasses}
      >
        <Stack gap="md">
          <Text size="sm">{error.message}</Text>
          <Group gap="sm">
            <Button
              onClick={onChoose}
              leftSection={<IconFolderOpen size={16} stroke={1.8} aria-hidden />}
            >
              Choose what to do
            </Button>
            <HomeButton />
          </Group>
          {after}
        </Stack>
      </Alert>
    );

  if (ending === "declined" || ending === "stopped")
    return (
      <Alert
        data-tone="gray"
        role="region"
        data-ending={ending}
        title={heading(
          ending === "declined" ? "Not sent — nothing left this computer" : "Stopped by you",
        )}
        icon={
          ending === "declined" ? (
            <IconInfoCircle size={20} stroke={1.8} />
          ) : (
            <IconPlayerStopFilled size={18} />
          )
        }
        classNames={alertClasses}
      >
        <Stack gap="md">
          <Text size="sm">
            {ending === "declined"
              ? "No code was sent to a model. Try again to see what would be sent, or pick another change."
              : "Nothing more is sent. The stages that finished are kept, so trying again picks up from there."}
          </Text>
          <Group gap="sm">
            {again}
            <HomeButton />
          </Group>
          {after}
        </Stack>
      </Alert>
    );

  const facts = failureFacts(error.details);
  return (
    <Alert
      data-tone="red"
      data-ending={ending}
      title={heading("The story could not be told")}
      icon={<IconAlertCircle size={20} stroke={1.8} />}
      classNames={alertClasses}
    >
      <Stack gap="md">
        <Text size="sm">{error.message}</Text>
        {facts.length ? (
          <Table
            variant="vertical"
            layout="fixed"
            withTableBorder
            fz="xs"
            className={styles.facts}
            aria-label="What happened"
          >
            <Table.Tbody>
              {facts.map(([k, v]) => (
                <Table.Tr key={k}>
                  <Table.Th scope="row">{k}</Table.Th>
                  <Table.Td>
                    {k === "Log" || k === "Claude Code said" ? <code>{v}</code> : v}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        ) : null}
        {error.hint ? (
          <Text size="sm" c="dimmed">
            {error.hint}
          </Text>
        ) : null}
        <Group gap="sm">
          {again}
          {SOURCE_ERRORS.has(error.code) ? (
            <Button
              component={Link}
              to={newHref(job)}
              variant="default"
              leftSection={<IconFolderOpen size={16} stroke={1.8} aria-hidden />}
            >
              Browse a repository
            </Button>
          ) : null}
          <HomeButton />
        </Group>
        {after}
      </Stack>
    </Alert>
  );
}

function Fact({ term, children }: { term: string; children: ReactNode }) {
  return (
    <Table.Tr>
      <Table.Th scope="row">{term}</Table.Th>
      <Table.Td>{children}</Table.Td>
    </Table.Tr>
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
    <Card component="section" aria-labelledby="consent-title" className={styles.consent}>
      <Title order={2} id="consent-title" className={styles.consentTitle}>
        Before anything is sent
      </Title>
      <Text size="sm" c="dimmed" mt={4} mb="lg">
        This story will send code to {preview.recipient} through your Claude Code. Nothing has been
        sent yet.
      </Text>
      <Table variant="vertical" layout="fixed" withTableBorder className={styles.preview}>
        <Table.Tbody>
          {preview.change ? (
            <Fact term="Change">
              <Code>{preview.change.label}</Code>
              {preview.change.subject ? ` · ${preview.change.subject}` : ""}
            </Fact>
          ) : null}
          <Fact term="Sent to">
            {preview.models?.length ? (
              <ul className={styles.models}>
                {sentToText(preview.models).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            ) : null}
            <span className={styles.via}>{preview.recipient}, through your Claude Code</span>
          </Fact>
          <Fact term="Repository">
            <span className={styles.mono}>{preview.repo}</span>
          </Fact>
          <Fact term="Code included">
            {plural(preview.files, "file")} · ~{preview.diffKb} KB of diff, plus surrounding code
          </Fact>
          {preview.changedLines !== undefined ? (
            <Fact term="Size">
              {plural(preview.changedLines, "changed line")} to read, mechanical changes set aside
              {preview.lineLimit && preview.changedLines > preview.lineLimit ? (
                <span className={styles.sizeNote}>
                  <IconAlertTriangle size={14} stroke={1.8} aria-hidden />
                  <span>
                    More than the {preview.lineLimit.toLocaleString("en")} stories work best with:
                    before any model reads it, you&rsquo;ll be asked whether to tell it anyway or
                    pick a smaller range.
                  </span>
                </span>
              ) : null}
            </Fact>
          ) : null}
          <Fact term="Also included">{preview.alsoIncluded.join(", ") || "nothing else"}</Fact>
          <Fact term="Investigation">
            {preview.investigation.enabled
              ? `The model may read up to ${preview.investigation.maxCalls} more files (read-only); they're listed afterwards.`
              : "Off (diff only)."}
          </Fact>
          {preview.neverSent ? (
            <Fact term="Never sent">
              {plural(preview.neverSent, "generated, lock, vendored or binary file")}
            </Fact>
          ) : null}
          <Fact term="Billing">{preview.billing}</Fact>
          <Fact term="Data policy">{preview.policy}</Fact>
        </Table.Tbody>
      </Table>
      <Group gap="sm" mt="xl">
        <Button
          disabled={busy}
          onClick={() => onAnswer(true)}
          leftSection={<IconSend size={16} stroke={1.8} aria-hidden />}
        >
          Send and tell the story
        </Button>
        <Button variant="default" disabled={busy} onClick={() => onAnswer(false)}>
          Cancel
        </Button>
      </Group>
      {error ? (
        <Text size="sm" className={styles.problem} role="alert" mt="sm">
          {error}
        </Text>
      ) : null}
      <Text size="xs" c="dimmed" mt="md">
        Once you send, you won’t be asked again for this repository.
      </Text>
    </Card>
  );
}

const plural = (n: number, w: string) => `${n.toLocaleString("en")} ${w}${n === 1 ? "" : "s"}`;
const stripTicks = (s: string) => s.replace(/`/g, "");

/** The last few reads, without the latest when it is the live summary (it is shown once). */
const earlierReads = (st: { reads: string[]; summary?: string | undefined }) =>
  (st.reads.at(-1) === st.summary ? st.reads.slice(0, -1) : st.reads).slice(-5);
