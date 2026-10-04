import { existsSync, statSync } from "node:fs";
import { resolve as resolvePath } from "node:path";
import { EngineError, type SourceRef } from "@himyc/schema";

export const INPUT_EXAMPLES = [
  "https://github.com/owner/repo/pull/123",
  "https://github.com/owner/repo/commit/<sha>",
  "https://github.com/owner/repo/compare/main...feature",
  "owner/repo#123",
  "owner/repo@<sha>",
  ".                       (latest commit of the repo in the current directory)",
  "HEAD~1                  (a commit in the current directory's repo)",
  "main..feature           (a range; `a...b` uses the merge base like a PR)",
  "feature                 (a branch, compared with its merge base on the default branch)",
  "~/code/app@a1b2c3 · ~/code/app main..feature",
];

const GH_HOSTS = new Set(["github.com", "www.github.com"]);

function invalid(input: string, why: string): EngineError {
  return new EngineError("INPUT_INVALID", `Can't use "${input}": ${why}`, {
    hint: `Try one of:\n  ${INPUT_EXAMPLES.join("\n  ")}`,
  });
}

/**
 * Parse a user input into a SourceRef. Pure apart from checking whether a
 * local path exists. `cwd` anchors relative local inputs.
 */
export function parseInput(rawInput: string, cwd: string = process.cwd()): SourceRef {
  const input = rawInput.trim();
  if (!input) throw invalid(rawInput, "the input is empty");

  // ── GitHub URLs ────────────────────────────────────────────────
  if (/^https?:\/\//i.test(input)) {
    let url: URL;
    try {
      url = new URL(input);
    } catch {
      throw invalid(input, "not a valid URL");
    }
    if (!GH_HOSTS.has(url.hostname.toLowerCase()))
      throw invalid(input, "only github.com URLs are supported for now");
    const parts = url.pathname.split("/").filter(Boolean);
    const [owner, repo, kind, ...rest] = parts;
    if (!owner || !repo) throw invalid(input, "the URL doesn't name a repository");
    const base = { host: "github.com", owner, repo: repo.replace(/\.git$/, "") };
    if (kind === "pull" && rest[0] && /^\d+$/.test(rest[0])) {
      // /pull/N, /pull/N/files, /pull/N/commits/<sha>
      if (rest[1] === "commits" && rest[2] && /^[0-9a-f]{7,40}$/i.test(rest[2]))
        return { kind: "github-commit", ...base, sha: rest[2] };
      return { kind: "github-pr", ...base, number: Number(rest[0]) };
    }
    if (kind === "commit" && rest[0] && /^[0-9a-f]{7,40}$/i.test(rest[0]))
      return { kind: "github-commit", ...base, sha: rest[0] };
    if (kind === "compare" && rest.length) {
      const spec = decodeURIComponent(rest.join("/"));
      const m = /^(.+?)\.{2,3}(.+)$/.exec(spec);
      if (!m) throw invalid(input, "compare URLs need the form base...head");
      return { kind: "github-compare", ...base, base: m[1]!, head: m[2]! };
    }
    throw invalid(input, "link to a pull request, a commit or a compare view");
  }

  // ── GitHub short forms ─────────────────────────────────────────
  const short = /^([\w.-]+)\/([\w.-]+)(#(\d+)|@([0-9a-f]{7,40}))$/i.exec(input);
  if (short && !existsSync(resolvePath(cwd, short[1]!))) {
    const base = { host: "github.com", owner: short[1]!, repo: short[2]! };
    if (short[4]) return { kind: "github-pr", ...base, number: Number(short[4]) };
    return { kind: "github-commit", ...base, sha: short[5]! };
  }

  // ── Local: "<path> <rev-or-range>" ────────────────────────────
  const spaced = /^(\S+)\s+(\S+)$/.exec(input);
  if (spaced && isDir(resolvePath(cwd, expandHome(spaced[1]!)))) {
    return localFrom(resolvePath(cwd, expandHome(spaced[1]!)), spaced[2]!);
  }

  // ── Local: "<path>@<rev>" ─────────────────────────────────────
  const at = /^(.+)@([^@/\s][^@\s]*)$/.exec(input);
  if (at && isDir(resolvePath(cwd, expandHome(at[1]!)))) {
    return localFrom(resolvePath(cwd, expandHome(at[1]!)), at[2]!);
  }

  // ── Local: "<path>" → its HEAD commit ──────────────────────────
  const asPath = resolvePath(cwd, expandHome(input));
  if (isDir(asPath)) return { kind: "local-commit", repoPath: asPath, rev: "HEAD" };

  // ── Local: rev or range in cwd ─────────────────────────────────
  if (/^[\w./~^@{}-]+$/.test(input)) return localFrom(cwd, input);

  throw invalid(input, "it is neither a GitHub link nor a local repository/revision");
}

function localFrom(repoPath: string, spec: string): SourceRef {
  const three = /^(.+)\.\.\.(.+)$/.exec(spec);
  const two = /^(.+)\.\.(.+)$/.exec(spec);
  const ref: SourceRef = three
    ? { kind: "local-range", repoPath, base: three[1]!, head: three[2]!, mergeBase: true }
    : two
      ? { kind: "local-range", repoPath, base: two[1]!, head: two[2]! }
      : { kind: "local-commit", repoPath, rev: spec };
  assertSafeRevs(ref);
  return ref;
}

/** A revision is never allowed to look like a git option (`--output=…`). */
export function isSafeRev(rev: string): boolean {
  return /^[\w./~^@{}+-]+$/.test(rev) && !rev.startsWith("-") && rev.length <= 250;
}

export function assertSafeRevs(ref: SourceRef) {
  const revs =
    ref.kind === "local-commit"
      ? [ref.rev]
      : ref.kind === "local-range"
        ? [ref.base, ref.head]
        : [];
  for (const r of revs)
    if (!isSafeRev(r)) throw invalid(r, "that doesn't look like a git revision");
}

function isDir(p: string): boolean {
  try {
    return existsSync(p) && statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function expandHome(p: string): string {
  return p.startsWith("~/") ? `${process.env.HOME ?? ""}${p.slice(1)}` : p;
}
