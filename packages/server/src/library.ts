// The story library (Epic 16): saved stories plus the ones being told right now.
import {
  describeSource,
  type JobInfo,
  type LibraryItem,
  type LibraryModel,
  libraryRepo,
  libraryRepoFromInput,
  librarySource,
  modelLabel,
} from "@himyc/schema";
import type { Engine } from "./engine";
import type { JobRunner } from "./jobs";

/** The models a run was started with, named as a saved story's are (no calls made yet). */
function runModels(engine: Engine, info: JobInfo): LibraryModel[] {
  const p = engine.profile(info.models);
  const out: LibraryModel[] = [];
  for (const [model, effort] of [
    [p.roles.writing ?? p.default, info.models?.main?.effort],
    [p.roles.light ?? p.default, info.models?.light?.effort],
  ] as const) {
    const served = engine.resolveModel(model);
    const label = modelLabel(served);
    if (out.some((m) => m.label === label)) continue;
    out.push({
      model,
      label,
      stages: 0,
      ...(served !== model ? { servedModel: served } : {}),
      ...(effort ? { efforts: [effort] } : {}),
    });
  }
  return out;
}

/**
 * Stories being told come first (newest first), then saved stories and runs
 * that failed, newest first. A run that failed while telling a story, without
 * saving one, stays listed as failed until it is dismissed or the reader stops,
 * so its card doesn't silently vanish. Runs that never got that far (a
 * mistyped path) or were cancelled are not listed.
 */
export function library(engine: Engine, jobs: JobRunner): LibraryItem[] {
  const saved = engine.store.listStories();
  const byId = new Map(saved.map((s) => [s.id, s]));
  const running: LibraryItem[] = [];
  const failed: LibraryItem[] = [];
  const all = jobs.list();
  all.forEach((info, i) => {
    if (info.status === "done") return;
    const job = jobs.get(info.id);
    const told = info.storyId ? byId.get(info.storyId) : undefined;
    if (info.status === "failed") {
      const error = job?.events.findLast((e) => e.type === "error");
      if (told || !info.storyId || !error || error.error.code === "CANCELLED") return;
    }
    // tried again since ("Try again", "Tell it anyway", the same change from another
    // page): the newer run speaks for a failed one or one left waiting for consent
    if (
      (info.status === "failed" || info.status === "needs-consent") &&
      info.storyId &&
      all.slice(i + 1).some((j) => j.storyId === info.storyId)
    )
      return;
    const status = info.status === "failed" ? "failed" : "running";
    const waiting = info.status === "needs-consent" ? { needsConsent: true } : {};
    if (told) {
      // told again (another run of the same change and models): its card moves up
      byId.delete(told.id);
      running.push({ ...told, status, jobId: info.id, ...waiting });
      return;
    }
    const partial = job?.events.findLast((e) => e.type === "partial");
    // a change above the size limit stopped before any model read it: a decision, not a fault
    const tooLarge = job?.events.some(
      (e) => e.type === "error" && e.error.code === "CHANGE_TOO_LARGE",
    );
    const ref = job?.source ?? info.source;
    const repo = ref ? libraryRepo(ref) : libraryRepoFromInput(info.input);
    const source = ref ? librarySource(ref, job?.headSha) : undefined;
    const about = repo?.name ?? info.input;
    const item: LibraryItem = {
      id: info.storyId ?? info.id,
      title:
        partial?.headline ||
        (status !== "failed"
          ? `A new story about ${about}`
          : tooLarge
            ? `A big change in ${about} waits for your OK`
            : `A story about ${about} could not be told`),
      // like a saved story's: the change in full ("/Users/me/bovi@85b44e2"), once known
      source: ref
        ? describeSource(
            ref.kind === "local-commit" && job?.headSha ? { ...ref, rev: job.headSha } : ref,
          )
        : info.input,
      generatedAt: info.createdAt,
      status,
      jobId: info.id,
      ...waiting,
      ...(status === "failed" && tooLarge ? { waitingForSize: true } : {}),
      ...(repo ? { repo } : {}),
      ...(source ? { sourceKind: source.kind, sourceLabel: source.label } : {}),
      models: runModels(engine, info),
    };
    (status === "failed" ? failed : running).push(item);
  });
  const rest = [...failed, ...byId.values()].sort((a, b) =>
    b.generatedAt.localeCompare(a.generatedAt),
  );
  return [...running.reverse(), ...rest];
}
