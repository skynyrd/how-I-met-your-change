// Engine API DTOs (Epic 02 routes). Shared by packages/server and apps/web.
import { z } from "zod";
import { SourceRef } from "./source";
import { ChangeStory } from "./story";

/** What would leave the machine, shown before any model call (Epic 13 D13.1). */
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

/** Model + effort for the two groups of stages; unset fields keep the defaults. */
export const ModelChoice = z.object({
  /** Investigation, structure and all the writing. */
  main: ModelSetting.optional(),
  /** Sorting every change (triage), which defaults to a fast model. */
  light: ModelSetting.optional(),
});
export type ModelChoice = z.infer<typeof ModelChoice>;

export const ModelOption = z.object({
  id: z.string(),
  /** Readable name with the version ("Opus 5.5"). */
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
});
export type CreateStoryRequest = z.infer<typeof CreateStoryRequest>;

export const JobStatus = z.enum(["preparing", "needs-consent", "running", "done", "failed"]);
export type JobStatus = z.infer<typeof JobStatus>;

export const ApiError = z.object({
  code: z.string(),
  message: z.string(),
  hint: z.string().optional(),
});
export type ApiError = z.infer<typeof ApiError>;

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
    activity: z
      .enum(["queued", "launching", "started", "thinking", "writing", "using-tool", "silent"])
      .optional(),
    elapsedMs: z.number(),
    outputChars: z.number(),
    /** The model answering in this stage, once Claude Code reports it ("claude-haiku-4-5-20251001"). */
    model: z.string().optional(),
  }),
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
});
export type JobInfo = z.infer<typeof JobInfo>;

export const LibraryItem = z.object({
  id: z.string(),
  title: z.string(),
  source: z.string(),
  generatedAt: z.string(),
  status: z.string(),
});
export type LibraryItem = z.infer<typeof LibraryItem>;

/** `GET /api/stories/:id` while the story is still being generated. */
export const StoryPending = z.object({ status: z.literal("running"), jobId: z.string() });
export type StoryPending = z.infer<typeof StoryPending>;

/** `GET /api/doctor`: local checks only — none of them uses model quota. */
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
  logDir: z.string(),
  recentCalls: z.array(RecentCall),
});
export type DoctorReport = z.infer<typeof DoctorReport>;

// ── repository browser (local, read-only) ───────────────────────

export const DirEntry = z.object({ name: z.string(), path: z.string(), isRepo: z.boolean() });
export type DirEntry = z.infer<typeof DirEntry>;

export const DirListing = z.object({
  path: z.string(),
  parent: z.string().nullable(),
  home: z.string(),
  isRepo: z.boolean(),
  entries: z.array(DirEntry),
  recent: z.array(z.string()),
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

// ── contextual questions (Epic 12) ──────────────────────────────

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
