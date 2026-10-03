// Engine API DTOs (Epic 02 routes). Shared by packages/server and apps/web.
import { z } from "zod";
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

export const CreateStoryRequest = z.object({
  input: z.string().min(1).max(2000),
  /** The user accepted the egress preview for this repository + runner. */
  consent: z.boolean().optional(),
  model: z.string().max(100).optional(),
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
