// The story library (Epic 16): saved stories plus the ones being told right now.
import { type LibraryItem, libraryRepoFromInput } from "@himyc/schema";
import type { Engine } from "./engine";
import type { JobRunner } from "./jobs";

/** Stories being told come first (newest first), then saved stories, newest first. */
export function library(engine: Engine, jobs: JobRunner): LibraryItem[] {
  const saved = engine.store.listStories();
  const byId = new Map(saved.map((s, i) => [s.id, i]));
  const running: LibraryItem[] = [];
  for (const info of jobs.list()) {
    if (info.status === "done" || info.status === "failed") continue;
    const waiting = info.status === "needs-consent" ? { needsConsent: true } : {};
    const i = info.storyId ? byId.get(info.storyId) : undefined;
    if (i !== undefined) {
      // told again (another run of the same change and models)
      saved[i] = { ...saved[i]!, status: "running", jobId: info.id, ...waiting };
      continue;
    }
    const partial = jobs.get(info.id)?.events.findLast((e) => e.type === "partial") as
      | { headline: string }
      | undefined;
    const repo = libraryRepoFromInput(info.input);
    running.push({
      id: info.storyId ?? info.id,
      title: partial?.headline || `A new story about ${repo?.name ?? info.input}`,
      source: info.input,
      generatedAt: info.createdAt,
      status: "running",
      jobId: info.id,
      ...waiting,
      ...(repo ? { repo } : {}),
    });
  }
  return [...running.reverse(), ...saved];
}
