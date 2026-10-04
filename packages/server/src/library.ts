// The story library (Epic 16): saved stories plus the ones being told right now.
import { type LibraryItem, libraryRepoFromInput } from "@himyc/schema";
import type { Engine } from "./engine";
import type { JobRunner } from "./jobs";

/**
 * Stories being told come first (newest first), then saved stories, newest
 * first. A run that failed while telling a story, without saving one, stays
 * listed as failed until the reader stops, so its card doesn't silently vanish.
 * Runs that never got that far (a mistyped path) or were cancelled are not listed.
 */
export function library(engine: Engine, jobs: JobRunner): LibraryItem[] {
  const saved = engine.store.listStories();
  const byId = new Map(saved.map((s) => [s.id, s]));
  const live: LibraryItem[] = [];
  for (const info of jobs.list()) {
    if (info.status === "done") continue;
    const job = jobs.get(info.id);
    const told = info.storyId ? byId.get(info.storyId) : undefined;
    if (info.status === "failed") {
      const error = job?.events.findLast((e) => e.type === "error");
      if (told || !info.storyId || !error || error.error.code === "CANCELLED") continue;
    }
    const status = info.status === "failed" ? "failed" : "running";
    const waiting = info.status === "needs-consent" ? { needsConsent: true } : {};
    if (told) {
      // told again (another run of the same change and models): its card moves up
      byId.delete(told.id);
      live.push({ ...told, status, jobId: info.id, ...waiting });
      continue;
    }
    const partial = job?.events.findLast((e) => e.type === "partial");
    const repo = libraryRepoFromInput(info.input);
    const about = repo?.name ?? info.input;
    live.push({
      id: info.storyId ?? info.id,
      title:
        partial?.headline ||
        (status === "failed"
          ? `A story about ${about} could not be told`
          : `A new story about ${about}`),
      source: info.input,
      generatedAt: info.createdAt,
      status,
      jobId: info.id,
      ...waiting,
      ...(repo ? { repo } : {}),
    });
  }
  return [...live.reverse(), ...byId.values()];
}
