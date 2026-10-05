// Pure helpers for the library cards and their filters (unit-tested).
import type { LibraryItem } from "@himyc/schema";

/** A headline as plain text: inline `code` marks dropped. */
export const plainTitle = (title: string) => title.replace(/`/g, "");

export interface RepoCount {
  /** What `?repo=` holds: the name, or the full path or URL when two repositories share it. */
  key: string;
  /** The label: the name, told apart by its parent folder when two repositories share it. */
  name: string;
  /** The folder's path, or host/owner/repo. */
  full: string;
  count: number;
}

/**
 * The repositories in a list of stories, the most told first. One per
 * repository (its full path or URL), so two folders of the same name stay
 * apart: "features-repos2/catalog-api" next to "features-repos/catalog-api".
 */
export function reposOf(items: LibraryItem[]): RepoCount[] {
  const by = new Map<string, RepoCount>();
  for (const i of items) {
    if (!i.repo) continue;
    const r = by.get(i.repo.full) ?? {
      key: i.repo.name,
      name: i.repo.name,
      full: i.repo.full,
      count: 0,
    };
    r.count++;
    by.set(i.repo.full, r);
  }
  const list = [...by.values()];
  const named = new Map<string, number>();
  for (const r of list) named.set(r.name, (named.get(r.name) ?? 0) + 1);
  const shared = list.filter((r) => named.get(r.name)! > 1);
  for (const r of shared) {
    r.key = r.full;
    const parent = r.full.split(/[\\/]/).filter(Boolean).at(-2);
    r.name = parent ? `${parent}/${r.name}` : r.full;
  }
  // the same parent folder's name too: the whole path
  for (const r of shared) if (shared.some((o) => o !== r && o.name === r.name)) r.name = r.full;
  return list.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** The library's status filter: told (complete or partial), in progress (or waiting for you), failed. */
export type StatusGroup = "told" | "progress" | "failed";

export const STATUS_GROUPS: { value: StatusGroup; label: string }[] = [
  { value: "told", label: "Told" },
  { value: "progress", label: "In progress" },
  { value: "failed", label: "Failed" },
];

export function statusGroup(i: LibraryItem): StatusGroup {
  if (i.status === "complete" || i.status === "partial") return "told";
  // stopped for its size before any model read it: waiting for the reader, not a fault
  if (i.status === "running" || i.needsConsent || i.waitingForSize) return "progress";
  return "failed";
}

export interface LibraryFilter {
  /** A repository's key (RepoCount.key), or "" for all. */
  repo: string;
  /** Words that must all appear in the headline (or the source). */
  q: string;
  /** One status group, or "" (or nothing) for all. */
  status?: StatusGroup | "";
}

export function filterStories<T extends LibraryItem>(items: T[], f: LibraryFilter): T[] {
  const words = f.q.toLowerCase().split(/\s+/).filter(Boolean);
  const keyOf = new Map(reposOf(items).map((r) => [r.full, r.key]));
  return items.filter((i) => {
    if (f.repo && (!i.repo || keyOf.get(i.repo.full) !== f.repo)) return false;
    if (f.status && statusGroup(i) !== f.status) return false;
    if (!words.length) return true;
    const text = `${plainTitle(i.title)} ${i.sourceLabel ?? ""} ${i.source}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** ["Opus 5.5", "Haiku 4.5"], the busiest first (as the engine orders them). */
export function modelNames(item: LibraryItem): string[] {
  return [...new Set((item.models ?? []).map((m) => m.label))];
}

/** Tooltip with what each model did: "Opus 5.5 (claude-opus-5-5, effort high): 7 calls". */
export function modelsTitle(item: LibraryItem): string {
  return (item.models ?? [])
    .map((m) => {
      if (m.label === "Hand-written") return "Written by hand, as a reference";
      const name = m.servedModel ?? m.model;
      const detail = [
        name !== m.label ? name : "",
        m.efforts?.length ? `effort ${m.efforts.join("/")}` : "",
      ]
        .filter(Boolean)
        .join(", ");
      // a story still being told has made no calls yet
      const calls = m.stages ? `: ${m.stages} ${m.stages === 1 ? "call" : "calls"}` : "";
      return `${m.label}${detail ? ` (${detail})` : ""}${calls}`;
    })
    .join("\n");
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString("en")} ${n === 1 ? one : many}`;

/** ["47 files", "9 steps", "20 warnings"] */
export function countParts(item: LibraryItem): string[] {
  return [
    item.files !== undefined ? plural(item.files, "file") : "",
    item.steps !== undefined ? plural(item.steps, "step") : "",
    item.warnings ? plural(item.warnings, "warning") : "",
  ].filter(Boolean);
}

const DAY = 86_400_000;

/** "3 Oct" this year, "3 Oct 2025" before; `relative` says "today", "yesterday", "4 days ago" within a week. */
export function dateText(iso: string, now = new Date(), relative = false): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  if (relative) {
    const days = Math.round((midnight(now) - midnight(d)) / DAY); // round: DST days
    if (days === 0) return "today";
    if (days === 1) return "yesterday";
    if (days > 1 && days < 7) return `${days} days ago`;
  }
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  });
}

const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

export const STATUS_TEXT: Record<LibraryItem["status"], string> = {
  complete: "Complete",
  partial: "Partial",
  failed: "Failed",
  running: "Being told",
};
