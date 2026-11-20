// HTTP API types, shared by packages/server and apps/web.
import { z } from "zod";
import { highestEffort, modelLabel } from "./models";
import { describeSource, type GitHubPrRef, SourceRef } from "./source";
import { ChangeStory } from "./story";

/** What would leave the machine, shown before any model call. */
export const EgressPreview = z.object({
  repo: z.string(),
  recipient: z.string(),
  runner: z.string(),
  files: z.number().int(),
  diffKb: z.number().int(),
  alsoIncluded: z.array(z.string()),
  investigation: z.object({ enabled: z.boolean(), maxCalls: z.number().int() }),
  neverSent: z.number().int(),
  billing: z.string(),
  policy: z.string(),
  /** e.g. "bolt@85b44e2" and its commit subject. */
  change: z.object({ label: z.string(), subject: z.string().optional() }).optional(),
  models: z
    .array(
      z.object({
        label: z.string(),
        effort: z.string().optional(),
        role: z.enum(["analysis and writing", "sorting"]),
      }),
    )
    .optional(),
  /** Story-relevant changed lines (mechanical changes excluded). */
  changedLines: z.number().int().nonnegative().optional(),
  /** Above this, a run stops before any model call and asks (CHANGE_TOO_LARGE). */
  lineLimit: z.number().int().positive().optional(),
  /** Test files not sent, because "Explain the tests" is off. */
  testsSetAside: z.number().int().nonnegative().optional(),
});
export type EgressPreview = z.infer<typeof EgressPreview>;

export const EffortLevel = z.enum(["low", "medium", "high", "xhigh", "max"]);
export type EffortLevel = z.infer<typeof EffortLevel>;

export const ModelSetting = z.object({
  /** A Claude Code model alias (`opus`) or full name (`claude-opus-5-5`). */
  model: z
    .string()
    .max(100)
    .regex(/^[\w.:\-[\]]+$/)
    .optional(),
  effort: EffortLevel.optional(),
});

export type ModelSetting = z.infer<typeof ModelSetting>;

/** Model + effort for the two groups of stages; unset fields keep the settings. */
export const ModelChoice = z.object({
  /** Investigation, structure and all the writing. */
  main: ModelSetting.optional(),
  /** Sorting every change (triage); unset follows `main`. */
  light: ModelSetting.optional(),
});
export type ModelChoice = z.infer<typeof ModelChoice>;

/** The saved model choice. Sorting and questions follow `main` unless set. */
export const ModelSettings = ModelChoice.extend({
  /** Answering questions about a story; unset follows `main`. */
  questions: ModelSetting.optional(),
});
export type ModelSettings = z.infer<typeof ModelSettings>;

export const EffectiveModel = z.object({
  model: z.string(),
  label: z.string(),
  effort: z.string().optional(),
});
export type EffectiveModel = z.infer<typeof EffectiveModel>;

/** Where stories are saved: the folder in use, and whether it can be used now. */
export const StoriesFolder = z.object({
  /** The folder in use. */
  path: z.string(),
  /** The folder used when none is chosen. */
  defaultPath: z.string(),
  /** A folder was chosen (false: the default one). */
  chosen: z.boolean(),
  /** A chosen folder exists and can be written to (the default one is made when needed). */
  usable: z.boolean(),
  /** Stories in it. */
  stories: z.number().int().nonnegative(),
});
export type StoriesFolder = z.infer<typeof StoriesFolder>;

/** GET/PUT /api/settings. `effective` is what the next story will run with. */
export const SettingsResponse = z.object({
  models: ModelSettings,
  /** Explain test code in stories (default off: tests are set aside under Other changes). */
  explainTests: z.boolean(),
  /** Where stories are saved (Settings, `himyc settings --stories-dir`). */
  storiesFolder: StoriesFolder,
  /** The template of an export's file name, e.g. "{repo}-{change}-story" (see `exportFileName`). */
  exportName: z.string(),
  /** Folders whose exported pages the home page lists (absolute paths). */
  exportFolders: z.array(z.string()),
  effective: z.object({
    main: EffectiveModel,
    light: EffectiveModel,
    questions: EffectiveModel,
  }),
  /** Only in the answer to a change of folder: what became of the stories saved before. */
  moved: z
    .object({ moved: z.number().int().nonnegative(), left: z.number().int().nonnegative() })
    .optional(),
});
export type SettingsResponse = z.infer<typeof SettingsResponse>;

/** PUT /api/settings: any of these; what is left out stays as it is. */
export const SettingsChange = z.object({
  models: ModelSettings.optional(),
  explainTests: z.boolean().optional(),
  /** A folder for the stories (`~` is the home folder), or null for the default one. */
  storiesDir: z.string().max(1024).nullable().optional(),
  /** With `storiesDir`: take the stories saved so far along (default true). */
  moveStories: z.boolean().optional(),
  /** The template of an export's file name, or null for the default. */
  exportName: z.string().max(200).nullable().optional(),
  /** Folders whose exported pages the home page lists (absolute paths). */
  exportFolders: z.array(z.string().min(1).max(4096)).max(100).optional(),
});
export type SettingsChange = z.infer<typeof SettingsChange>;

/** Model families this product never uses. */
export const EXCLUDED_MODEL_FAMILIES = ["haiku"] as const;

/** True for a model of an excluded family ("haiku", "claude-haiku-4-5-20251001"). */
export function isExcludedModel(id: string): boolean {
  const name = id.toLowerCase();
  return EXCLUDED_MODEL_FAMILIES.some((f) => name.split(/[^a-z0-9]+/).includes(f));
}

export const ModelOption = z.object({
  id: z.string(),
  label: z.string(),
  note: z.string().optional(),
  /** For an alias ("opus"): the model it currently resolves to ("claude-opus-5-5"). */
  resolvesTo: z.string().optional(),
});
export type ModelOption = z.infer<typeof ModelOption>;

export const CreateStoryRequest = z.object({
  input: z.string().min(1).max(2000),
  /** The user accepted the egress preview for this repository + runner. */
  consent: z.boolean().optional(),
  /** A structured source (from the repository browser); `input` is then just its label. */
  source: SourceRef.optional(),
  models: ModelChoice.optional(),
  investigation: z.boolean().optional(),
  allowLarge: z.boolean().optional(),
  /** Clone a repository above the clone size limit anyway (REPO_TOO_LARGE). */
  cloneLarge: z.boolean().optional(),
});
export type CreateStoryRequest = z.infer<typeof CreateStoryRequest>;

/** Looks for a GitHub change in a repository the user already has (REPO_TOO_LARGE). */
export const LocateRequest = z.object({
  source: SourceRef,
  folder: z.string().min(1).max(4096),
});
export type LocateRequest = z.infer<typeof LocateRequest>;

/** A GitHub change found in a local repository, to confirm before it is told. */
export const LocatedChange = z.object({
  /** The change as the local repository reads it (a range between commit ids). */
  source: SourceRef,
  repoPath: z.string(),
  title: z.string(),
  commitCount: z.number().int(),
  /** The latest commits of the change, newest last; at most 5. */
  commits: z.array(z.object({ sha: z.string(), subject: z.string(), author: z.string() })),
});
export type LocatedChange = z.infer<typeof LocatedChange>;

export const JobStatus = z.enum(["preparing", "needs-consent", "running", "done", "failed"]);
export type JobStatus = z.infer<typeof JobStatus>;

export const ApiError = z.object({
  code: z.string(),
  message: z.string(),
  hint: z.string().optional(),
  /** Facts behind the error, e.g. `{lines, units, limit}` for CHANGE_TOO_LARGE, `{path}` for a folder. */
  details: z.record(z.string(), z.unknown()).optional(),
});
export type ApiError = z.infer<typeof ApiError>;

const CallActivity = z.enum([
  "queued",
  "launching",
  "started",
  "thinking",
  "writing",
  "using-tool",
  "silent",
]);

export const ModelCall = z.object({
  /** The pipeline's name for it: "triage:2", "present:C3", "present:C3:notes". */
  call: z.string(),
  stage: z.string(),
  /** "stopped": the user stopped the run, or another call failed. */
  state: z.enum(["running", "done", "failed", "stopped", "cached"]),
  /** What was asked for ("opus" or a full name). */
  model: z.string(),
  /** What answered, once Claude Code says ("claude-opus-5-5"). */
  servedModel: z.string().optional(),
  effort: z.string().optional(),
  activity: CallActivity.optional(),
  /** Time since it started; its duration once it ended. */
  elapsedMs: z.number(),
  /** Claude Code's own API retries (rate limits, overload) so far. */
  retries: z.number().int().optional(),
  inputTokens: z.number().optional(),
  outputTokens: z.number().optional(),
});
export type ModelCall = z.infer<typeof ModelCall>;

/** Events of one generation job, streamed over SSE and replayed on reconnect. */
export const JobEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("source"), phase: z.string(), detail: z.string().optional() }),
  z.object({ type: z.literal("consent"), preview: EgressPreview }),
  z.object({ type: z.literal("story-id"), storyId: z.string() }),
  z.object({
    type: z.literal("stage"),
    stage: z.string(),
    status: z.enum(["start", "done", "skipped", "failed"]),
    detail: z.string().optional(),
  }),
  z.object({ type: z.literal("tool"), stage: z.string(), summary: z.string() }),
  z.object({
    type: z.literal("progress"),
    stage: z.string(),
    /** 0…1 for the whole stage; absent when it can't be counted. */
    fraction: z.number().min(0).max(1).optional(),
    summary: z.string(),
    activity: CallActivity.optional(),
    elapsedMs: z.number(),
    outputChars: z.number(),
    /** The model answering in this stage, once Claude Code reports it ("claude-haiku-4-5-20251001"). */
    model: z.string().optional(),
  }),
  z.object({ type: z.literal("call"), call: ModelCall }),
  z.object({ type: z.literal("partial"), headline: z.string(), chapters: z.array(z.string()) }),
  z.object({ type: z.literal("warning"), code: z.string(), message: z.string() }),
  z.object({ type: z.literal("done"), storyId: z.string(), status: ChangeStory.shape.status }),
  z.object({ type: z.literal("error"), error: ApiError }),
]);
export type JobEvent = z.infer<typeof JobEvent>;

export const JobInfo = z.object({
  id: z.string(),
  input: z.string(),
  status: JobStatus,
  storyId: z.string().optional(),
  createdAt: z.string(),
  /** The change, once known: as asked for, then as resolved (a structured source). */
  source: SourceRef.optional(),
  models: ModelChoice.optional(),
});
export type JobInfo = z.infer<typeof JobInfo>;

/** The repository a story is about: `owner/repo` on GitHub, the folder name locally. */
export const LibraryRepo = z.object({
  /** Short name for badges and filters: "acme/shop", "bolt". */
  name: z.string(),
  /** The full location, for a tooltip: "github.com/acme/shop", "/Users/me/code/bolt". */
  full: z.string(),
  kind: z.enum(["github", "local"]),
});
export type LibraryRepo = z.infer<typeof LibraryRepo>;

/** One model that wrote (part of) a story, as recorded in its provenance. */
export const LibraryModel = z.object({
  /** What was asked for: an alias ("opus") or a full name. */
  model: z.string(),
  /** What answered, when the runner reported it ("claude-opus-5-5"). */
  servedModel: z.string().optional(),
  /** Readable name with the version when known: "Opus 5.5" (or "Hand-written"). */
  label: z.string(),
  efforts: z.array(z.string()).optional(),
  /** Number of stage calls. */
  stages: z.number().int().nonnegative(),
});
export type LibraryModel = z.infer<typeof LibraryModel>;

export const LibrarySourceKind = z.enum(["pr", "commit", "range", "branch"]);
export type LibrarySourceKind = z.infer<typeof LibrarySourceKind>;

export const LibraryItem = z.object({
  id: z.string(),
  /** The story's headline, as written (inline `code` marks included). */
  title: z.string(),
  /** `describeSource()` in full, e.g. "acme/shop#482", "/Users/me/code/bolt@5975565". */
  source: z.string(),
  generatedAt: z.string(),
  status: z.enum(["running", "partial", "complete", "failed"]),
  repo: LibraryRepo.optional(),
  sourceKind: LibrarySourceKind.optional(),
  /** "PR #482", "commit 5975565", "main..feature", "branch feature". */
  sourceLabel: z.string().optional(),
  /** When the change itself happened (merged, opened or committed). */
  changedAt: z.string().optional(),
  /** Models in order of how much of the story they wrote. */
  models: z.array(LibraryModel).optional(),
  files: z.number().int().nonnegative().optional(),
  additions: z.number().int().nonnegative().optional(),
  deletions: z.number().int().nonnegative().optional(),
  /** Steps in the reader: problem, solution, one per concept, big picture, other changes. */
  steps: z.number().int().nonnegative().optional(),
  warnings: z.number().int().nonnegative().optional(),
  /** Set while the story is being told: follow `/run/:jobId`. */
  jobId: z.string().optional(),
  /** The run waits for the user's go-ahead (the egress preview). */
  needsConsent: z.boolean().optional(),
  /** Stopped for its size before any model call (status "failed"); waits for the user. */
  waitingForSize: z.boolean().optional(),
});
export type LibraryItem = z.infer<typeof LibraryItem>;

const SHA = /^[0-9a-f]{7,40}$/i;
const folderName = (path: string) =>
  path
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .filter(Boolean)
    .pop() ?? path;

/** The repository of a source, for badges: never the full home path as the name. */
export function libraryRepo(ref: SourceRef): LibraryRepo {
  if (ref.kind === "local-commit" || ref.kind === "local-range")
    return { name: folderName(ref.repoPath), full: ref.repoPath, kind: "local" };
  return {
    name: `${ref.owner}/${ref.repo}`,
    full: `${ref.host}/${ref.owner}/${ref.repo}`,
    kind: "github",
  };
}

/**
 * A best guess at the repository from what the user typed, for a story that is
 * still being told: a GitHub URL or `owner/repo#123`, or a local path.
 */
export function libraryRepoFromInput(input: string): LibraryRepo | undefined {
  const s = input.trim();
  const gh =
    /(?:^|\/\/|@)(github\.[\w.-]+)[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/#?@]|$)/.exec(s) ??
    /^()([\w.-]+)\/([\w.-]+)#\d+$/.exec(s);
  if (gh)
    return {
      name: `${gh[2]}/${gh[3]}`,
      full: `${gh[1] || "github.com"}/${gh[2]}/${gh[3]}`,
      kind: "github",
    };
  if (/^(~|\/|[A-Za-z]:[\\/]|\.{1,2}[\\/])/.test(s)) {
    const path = s.replace(/@[^\\/]*$/, "");
    const name = folderName(path);
    if (name && name !== "." && name !== "..") return { name, full: path, kind: "local" };
  }
  return undefined;
}

/** What kind of change, and a short label for it: "PR #482", "commit 5975565". */
export function librarySource(
  ref: SourceRef,
  headSha?: string,
): { kind: LibrarySourceKind; label: string } {
  const short = (rev: string) => (SHA.test(rev) ? rev.slice(0, 7) : rev);
  const pr = (p?: GitHubPrRef) => (p ? ` · PR #${p.number}` : "");
  switch (ref.kind) {
    case "github-pr":
      return { kind: "pr", label: `PR #${ref.number}` };
    case "github-commit":
      return { kind: "commit", label: `commit ${short(ref.sha)}` };
    case "github-compare":
      return { kind: "range", label: `${short(ref.base)}...${short(ref.head)}` };
    case "local-commit": {
      // "HEAD" or "main~2" mean little later; the commit they resolved to does
      const rev = !SHA.test(ref.rev) && headSha && SHA.test(headSha) ? headSha : ref.rev;
      return { kind: "commit", label: `commit ${short(rev)}${pr(ref.enrichedFrom)}` };
    }
    case "local-range":
      // base...head is a branch since it left base (like a pull request)
      return ref.mergeBase && !SHA.test(ref.head) && ref.head !== "HEAD"
        ? { kind: "branch", label: `branch ${ref.head}${pr(ref.enrichedFrom)}` }
        : {
            kind: "range",
            label: `${short(ref.base)}${ref.mergeBase ? "..." : ".."}${short(ref.head)}${pr(ref.enrichedFrom)}`,
          };
  }
}

/**
 * The models a story was written with, the busiest first: a model used by more
 * kinds of stages (structure, narrative, concepts…) comes before one that only
 * sorted changes (triage).
 */
export function libraryModels(stages: ChangeStory["provenance"]["stages"]): LibraryModel[] {
  // a stage that didn't report what answered (a cached one, say) ran on what the
  // same request was served elsewhere in the story: "opus" → "claude-opus-5-5",
  // so the card says "Opus 5.5", not "Opus 5.5 · Opus" (only when unambiguous)
  const served = new Map<string, Set<string>>();
  for (const s of stages)
    if (s.servedModel && s.runner !== "human")
      served.set(s.model, (served.get(s.model) ?? new Set()).add(s.servedModel));
  const servedFor = (model: string) => {
    const set = served.get(model);
    return set?.size === 1 ? [...set][0] : undefined;
  };
  const by = new Map<
    string,
    LibraryModel & { kinds: Set<string>; first: number; effortSet: Set<string> }
  >();
  stages.forEach((s, i) => {
    const human = s.runner === "human";
    const servedModel = human ? undefined : (s.servedModel ?? servedFor(s.model));
    const key = human ? "human" : (servedModel ?? s.model);
    let m = by.get(key);
    if (!m) {
      m = {
        model: s.model,
        label: human ? "Hand-written" : modelLabel(key),
        stages: 0,
        kinds: new Set(),
        first: i,
        effortSet: new Set(),
      };
      if (servedModel) m.servedModel = servedModel;
      by.set(key, m);
    }
    m.stages++;
    m.kinds.add(s.name.split(":")[0]!);
    if (s.effort) m.effortSet.add(s.effort);
  });
  return [...by.values()]
    .sort((a, b) => b.kinds.size - a.kinds.size || a.first - b.first)
    .map(({ kinds: _k, first: _f, effortSet, ...m }) => {
      // the chosen effort: narrow calls (a summary, follow-ups) run capped below it
      const effort = highestEffort(effortSet);
      return effort ? { ...m, efforts: [effort] } : m;
    });
}

/** Must match the step count of the web app's stepper. */
function stepCount(s: ChangeStory): number {
  const concepts = new Set(s.concepts.map((c) => c.id));
  return (
    (s.problem ? 1 : 0) +
    (s.solution ? 1 : 0) +
    s.teachingOrder.filter((id) => concepts.has(id)).length +
    (s.synthesis ? 1 : 0) +
    1 // other changes
  );
}

/**
 * Bump whenever `libraryItem()` would build a different card from the same
 * story: the engine's index (`stories/index.json`) keeps cards until it does.
 */
export const LIBRARY_CARD_VERSION = 3;

/** A story's library card. The engine's index and the web app's sample stories both use it. */
export function libraryItem(
  story: ChangeStory,
  stats?: { files: number; additions: number; deletions: number },
): LibraryItem {
  const source = librarySource(story.source, story.meta.headSha);
  const last = story.meta.commits.at(-1)?.date;
  const changedAt = story.meta.mergedAt ?? story.meta.createdAt ?? last;
  return {
    id: story.id,
    title: story.headline,
    source: describeSource(story.source),
    generatedAt: story.provenance.generatedAt,
    status: story.status,
    repo: libraryRepo(story.source),
    sourceKind: source.kind,
    sourceLabel: source.label,
    ...(changedAt ? { changedAt } : {}),
    models: libraryModels(story.provenance.stages),
    ...(stats
      ? { files: stats.files, additions: stats.additions, deletions: stats.deletions }
      : {}),
    steps: stepCount(story),
    warnings: story.warnings.length,
  };
}

/** A folder whose exported pages the home page lists (Settings, `himyc settings --watch`). */
export const WatchedFolder = z.object({
  path: z.string(),
  name: z.string(),
  /** False when the folder is gone or can't be read. */
  readable: z.boolean(),
});
export type WatchedFolder = z.infer<typeof WatchedFolder>;

/** An offline page in a watched folder, and the story it holds. */
export const ExportPage = z.object({
  /** Names the file in `POST /api/pages/:id/open`: a page is opened by id, never by a path. */
  id: z.string(),
  fileName: z.string(),
  folder: z.string(),
  size: z.number().int().nonnegative(),
  modifiedAt: z.string(),
  exportedAt: z.string().optional(),
  /** The story as a library card; fewer facts for a page from another version of himyc. */
  story: LibraryItem,
});
export type ExportPage = z.infer<typeof ExportPage>;

/** `GET /api/pages`: the watched folders and the pages in them, newest first. */
export const ExportPageList = z.object({
  folders: z.array(WatchedFolder),
  pages: z.array(ExportPage),
  /** A folder to offer while none is watched: Downloads, where browsers save exports. */
  suggested: z.string().optional(),
});
export type ExportPageList = z.infer<typeof ExportPageList>;

/** `GET /api/stories/:id` while the story is still being generated. */
export const StoryPending = z.object({ status: z.literal("running"), jobId: z.string() });
export type StoryPending = z.infer<typeof StoryPending>;

/** `GET /api/doctor`: local checks only, none of them uses model quota. */
export const DoctorCheck = z.object({
  id: z.string(),
  label: z.string(),
  ok: z.boolean(),
  detail: z.string(),
  fix: z.string().optional(),
});
export type DoctorCheck = z.infer<typeof DoctorCheck>;

export const RecentCall = z.object({
  file: z.string(),
  stage: z.string(),
  /** The model that was asked for (`--model`). */
  model: z.string().optional(),
  /** The model Claude Code reported in its init event. */
  servedModel: z.string().optional(),
  effort: z.string().optional(),
  startedAt: z.string(),
  /** ms until Claude Code reported its session had started */
  startedAfterMs: z.number().optional(),
  durationMs: z.number().optional(),
  outcome: z.enum(["ok", "error", "unfinished"]),
  detail: z.string().optional(),
});
export type RecentCall = z.infer<typeof RecentCall>;

export const DoctorReport = z.object({
  checks: z.array(DoctorCheck),
  claude: z.object({
    available: z.boolean(),
    authenticated: z.union([z.boolean(), z.literal("unknown")]),
    detail: z.string(),
    billingNote: z.string().optional(),
  }),
  dataDir: z.string(),
  /** Where stories are saved (the data directory's own `stories` unless Settings choose one). */
  storiesDir: z.string().optional(),
  logDir: z.string(),
  recentCalls: z.array(RecentCall),
});
export type DoctorReport = z.infer<typeof DoctorReport>;

// Local repository browser (read-only)
export const DirEntry = z.object({ name: z.string(), path: z.string(), isRepo: z.boolean() });
export type DirEntry = z.infer<typeof DirEntry>;

export const DirListing = z.object({
  path: z.string(),
  parent: z.string().nullable(),
  home: z.string(),
  isRepo: z.boolean(),
  entries: z.array(DirEntry),
  recent: z.array(z.string()),
  /** The repository bare revisions ("HEAD~1", "main..feature") are read in: the one himyc started in. */
  cwdRepo: z.object({ name: z.string(), root: z.string() }).nullable().optional(),
});
export type DirListing = z.infer<typeof DirListing>;

export const BranchSummary = z.object({
  name: z.string(),
  current: z.boolean(),
  sha: z.string(),
  subject: z.string(),
  date: z.string(),
});
export type BranchSummary = z.infer<typeof BranchSummary>;

export const RepoSummary = z.object({
  root: z.string(),
  name: z.string(),
  branch: z.string().nullable(),
  headSha: z.string(),
  defaultBranch: z.string().nullable(),
  branches: z.array(BranchSummary),
});
export type RepoSummary = z.infer<typeof RepoSummary>;

export const CommitSummary = z.object({
  sha: z.string(),
  short: z.string(),
  subject: z.string(),
  author: z.string(),
  date: z.string(),
  refs: z.array(z.string()),
  parents: z.number().int(),
});
export type CommitSummary = z.infer<typeof CommitSummary>;

export const QuestionRequest = z.object({
  question: z.string().trim().min(1).max(2000),
  /** The step the reader is on ("problem", "c-C2", …). */
  stepId: z.string().max(40).optional(),
  /** The walkthrough note the question is about. */
  note: z.object({ n: z.number().int().positive(), text: z.string().max(4000) }).optional(),
  /** Answers in the same thread see the earlier questions. */
  threadId: z.string().max(80).optional(),
  model: ModelSetting.optional(),
});
export type QuestionRequest = z.infer<typeof QuestionRequest>;

export const Answer = z.object({
  id: z.string(),
  storyId: z.string(),
  threadId: z.string(),
  stepId: z.string().optional(),
  note: z.object({ n: z.number(), text: z.string() }).optional(),
  question: z.string(),
  answer: z.string(),
  /** The model that was asked for (an alias such as "sonnet", or a full name). */
  model: z.string(),
  /** The model that actually answered ("claude-sonnet-5-5"), when reported. */
  servedModel: z.string().optional(),
  effort: z.string().optional(),
  createdAt: z.string(),
  durationMs: z.number().optional(),
  filesRead: z.array(z.string()),
  status: z.enum(["done", "error"]),
  error: ApiError.optional(),
});
export type Answer = z.infer<typeof Answer>;

export const AnswerEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("delta"), text: z.string() }),
  z.object({ type: z.literal("activity"), summary: z.string() }),
  z.object({ type: z.literal("tool"), summary: z.string() }),
  z.object({ type: z.literal("done"), answer: Answer }),
  z.object({ type: z.literal("error"), error: ApiError }),
]);
export type AnswerEvent = z.infer<typeof AnswerEvent>;
