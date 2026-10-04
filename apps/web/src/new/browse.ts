// Pure helpers for the "New story" page (unit-tested in test/library.test.ts).
import type { LibraryItem, ModelChoice, ModelOption, RepoSummary } from "@himyc/schema";
import { labelFor } from "./modelNames";

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** "5 minutes ago", "1 hour ago", "3 days ago"; older than a month: "4 Sep 2026". */
export function rel(iso: string, now = Date.now()): string {
  const d = (now - new Date(iso).getTime()) / 1000;
  if (Number.isNaN(d)) return "";
  if (d < 3600) return `${plural(Math.max(1, Math.round(d / 60)), "minute")} ago`;
  if (d < 86400) return `${plural(Math.round(d / 3600), "hour")} ago`;
  if (d < 86400 * 30) return `${plural(Math.round(d / 86400), "day")} ago`;
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/**
 * The range offered first: the current branch since it left the default
 * branch (like a pull request) when they differ, otherwise the last commit.
 */
export function defaultRange(repo: Pick<RepoSummary, "branch" | "defaultBranch">): {
  base: string;
  head: string;
  mergeBase: boolean;
} {
  if (repo.defaultBranch && repo.branch && repo.branch !== repo.defaultBranch)
    return { base: repo.defaultBranch, head: repo.branch, mergeBase: true };
  return { base: "HEAD~1", head: "HEAD", mergeBase: false };
}

/**
 * Stories already told about commits of a repository, by the commit's short
 * SHA (7 characters): the newest story per commit.
 */
export function toldCommits<T extends LibraryItem>(items: T[], root: string): Map<string, T> {
  const out = new Map<string, T>();
  for (const i of items) {
    if (i.jobId || i.status === "failed" || i.repo?.kind !== "local") continue;
    if (i.repo.full.replace(/[\\/]+$/, "") !== root.replace(/[\\/]+$/, "")) continue;
    const m = i.sourceKind === "commit" ? /^commit ([0-9a-f]{7})/.exec(i.sourceLabel ?? "") : null;
    if (m && !out.has(m[1]!)) out.set(m[1]!, i);
  }
  return out;
}

/** "Opus 5.5 · Haiku 4.5": the two models a story would be told with, by version. */
export function modelsLine(choice: ModelChoice, models: ModelOption[]): string {
  const part = (setting: ModelChoice["main"], fallback: string) =>
    `${labelFor(setting?.model ?? fallback, models)}${setting?.effort ? ` ${setting.effort}` : ""}`;
  return [part(choice.main, "opus"), part(choice.light, "haiku")].join(" · ");
}
