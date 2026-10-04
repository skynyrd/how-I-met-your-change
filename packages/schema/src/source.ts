import { z } from "zod";

export const GitHubPrRef = z.object({
  host: z.string(),
  owner: z.string(),
  repo: z.string(),
  number: z.number().int().positive(),
});
export type GitHubPrRef = z.infer<typeof GitHubPrRef>;

export const SourceRef = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("github-pr"),
    host: z.string(),
    owner: z.string(),
    repo: z.string(),
    number: z.number().int().positive(),
  }),
  z.object({
    kind: z.literal("github-commit"),
    host: z.string(),
    owner: z.string(),
    repo: z.string(),
    sha: z.string(),
  }),
  z.object({
    kind: z.literal("github-compare"),
    host: z.string(),
    owner: z.string(),
    repo: z.string(),
    base: z.string(),
    head: z.string(),
  }),
  z.object({
    kind: z.literal("local-commit"),
    repoPath: z.string(),
    rev: z.string(),
    enrichedFrom: GitHubPrRef.optional(),
  }),
  z.object({
    kind: z.literal("local-range"),
    repoPath: z.string(),
    base: z.string(),
    head: z.string(),
    /** `base...head`: diff from the merge base (like a pull request). */
    mergeBase: z.boolean().optional(),
    enrichedFrom: GitHubPrRef.optional(),
  }),
]);
export type SourceRef = z.infer<typeof SourceRef>;

export const Person = z.object({
  name: z.string(),
  email: z.string().optional(),
  login: z.string().optional(),
});
export type Person = z.infer<typeof Person>;

export const CommitInfo = z.object({
  sha: z.string(),
  subject: z.string(),
  body: z.string().optional(),
  author: Person,
  date: z.string().optional(),
});
export type CommitInfo = z.infer<typeof CommitInfo>;

export const LinkedIssue = z.object({
  ref: z.string(),
  title: z.string(),
  body: z.string().optional(),
  url: z.string().optional(),
  state: z.string().optional(),
});
export type LinkedIssue = z.infer<typeof LinkedIssue>;

export const ChangeMeta = z.object({
  title: z.string(),
  description: z.string().optional(),
  authors: z.array(Person),
  createdAt: z.string().optional(),
  mergedAt: z.string().optional(),
  baseSha: z.string(),
  headSha: z.string(),
  mergeBaseSha: z.string().optional(),
  commits: z.array(CommitInfo),
  linkedIssues: z.array(LinkedIssue),
  labels: z.array(z.string()).optional(),
  url: z.string().optional(),
});
export type ChangeMeta = z.infer<typeof ChangeMeta>;

/** Human-readable one-liner for a source, e.g. "org/repo#482". */
/** A one-line name for a source. `short` names local repositories by their folder only. */
export function describeSource(ref: SourceRef, opts: { short?: boolean } = {}): string {
  const repo = (path: string) =>
    opts.short ? (path.split(/[\\/]/).filter(Boolean).pop() ?? path) : path;
  switch (ref.kind) {
    case "github-pr":
      return `${ref.owner}/${ref.repo}#${ref.number}`;
    case "github-commit":
      return `${ref.owner}/${ref.repo}@${ref.sha.slice(0, 7)}`;
    case "github-compare":
      return `${ref.owner}/${ref.repo} ${ref.base}...${ref.head}`;
    case "local-commit":
      return `${repo(ref.repoPath)}@${/^[0-9a-f]{40}$/.test(ref.rev) ? ref.rev.slice(0, 7) : ref.rev}`;
    case "local-range":
      return `${repo(ref.repoPath)} ${ref.base}${ref.mergeBase ? "..." : ".."}${ref.head}`;
  }
}
