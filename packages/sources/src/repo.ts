import { type CommitInfo, EngineError } from "@himyc/schema";
import { EMPTY_TREE, GitRunner } from "./git";
import type { FileAccessor, GrepHit, RepoContext, Side } from "./types";

const MAX_BLOB_BYTES = 2 * 1024 * 1024;
const SEP = "\x1f";
const REC = "\x1e";

/**
 * Read-only operations on a git repository (a working repo or a bare clone).
 * Never checks out, never writes refs except via explicit fetches by callers.
 */
export class GitRepo {
  constructor(
    readonly dir: string,
    readonly git: GitRunner = new GitRunner(),
    private readonly signal?: AbortSignal,
  ) {}

  run(
    args: string[],
    extra: { allowFailure?: boolean; timeoutMs?: number; authHeader?: string } = {},
  ) {
    return this.git.run(args, { cwd: this.dir, signal: this.signal, timeoutMs: 120_000, ...extra });
  }

  async revParse(rev: string): Promise<string | null> {
    const out = await this.run(["rev-parse", "--verify", "--quiet", `${rev}^{commit}`], {
      allowFailure: true,
    });
    return out ? out.trim() : null;
  }

  async mustRevParse(rev: string): Promise<string> {
    const sha = await this.revParse(rev);
    if (!sha)
      throw new EngineError("SOURCE_NOT_FOUND", `"${rev}" is not a commit in ${this.dir}`, {
        hint: "Check the revision name, or fetch it first.",
      });
    return sha;
  }

  async firstParent(sha: string): Promise<string> {
    const out = await this.run(["rev-list", "--parents", "-n", "1", sha]);
    const [, parent] = (out ?? "").trim().split(" ");
    return parent ?? EMPTY_TREE;
  }

  async parentCount(sha: string): Promise<number> {
    const out = await this.run(["rev-list", "--parents", "-n", "1", sha]);
    return Math.max(0, (out ?? "").trim().split(" ").length - 1);
  }

  async mergeBase(a: string, b: string): Promise<string> {
    const out = await this.run(["merge-base", a, b], { allowFailure: true });
    if (!out) throw new EngineError("SOURCE_NOT_FOUND", `No common ancestor between ${a} and ${b}`);
    return out.trim();
  }

  async diff(base: string, head: string): Promise<string> {
    const out = await this.run([
      "diff",
      "--find-renames",
      "--full-index",
      "--no-color",
      "--no-ext-diff",
      "--no-textconv",
      "-U3",
      base,
      head,
    ]);
    return out ?? "";
  }

  /** Commits reachable from head but not from base, oldest first. */
  async log(base: string | null, head: string, max = 250): Promise<CommitInfo[]> {
    const fmt = ["%H", "%an", "%ae", "%aI", "%s", "%b"].join(SEP) + REC;
    const range = base && base !== EMPTY_TREE ? `${base}..${head}` : head;
    const out = await this.run([
      "log",
      "--reverse",
      `--max-count=${max}`,
      `--format=${fmt}`,
      range,
    ]);
    return (out ?? "")
      .split(REC)
      .map((r) => r.replace(/^\n/, ""))
      .filter((r) => r.trim())
      .map((r) => {
        const [sha, name, email, date, subject, body] = r.split(SEP);
        const info: CommitInfo = {
          sha: sha!,
          subject: subject ?? "",
          author: { name: name ?? "" },
        };
        if (email) info.author.email = email;
        // older git writes UTC as "+00:00" in %aI, newer git as "Z": keep one spelling
        if (date) info.date = date.replace(/\+00:00$/, "Z");
        if (body?.trim()) info.body = body.trim();
        return info;
      });
  }

  async show(sha: string, path: string): Promise<string | null> {
    if (sha === EMPTY_TREE) return null;
    const size = await this.run(["cat-file", "-s", `${sha}:${path}`], { allowFailure: true });
    if (!size || Number(size.trim()) > MAX_BLOB_BYTES) return null;
    const buf = await this.git.run(["cat-file", "blob", `${sha}:${path}`], {
      cwd: this.dir,
      signal: this.signal,
      binary: true,
      allowFailure: true,
    });
    if (!buf || buf.includes(0)) return null; // missing or binary
    return buf.toString("utf8");
  }

  async lsTree(sha: string, dir = "", recursive = false): Promise<string[]> {
    if (sha === EMPTY_TREE) return [];
    const args = ["ls-tree", "--name-only", "-z", ...(recursive ? ["-r"] : []), sha];
    if (dir) args.push("--", dir.endsWith("/") ? dir : `${dir}/`);
    const out = await this.run(args, { allowFailure: true });
    return (out ?? "").split("\0").filter(Boolean);
  }

  async grep(
    sha: string,
    pattern: string,
    opts: { pathGlob?: string; maxHits?: number; fixed?: boolean } = {},
  ): Promise<GrepHit[]> {
    if (sha === EMPTY_TREE) return [];
    const args = ["grep", "-n", "-I", "--no-color", opts.fixed ? "-F" : "-E", "-e", pattern, sha];
    if (opts.pathGlob) args.push("--", opts.pathGlob);
    const out = await this.run(args, { allowFailure: true });
    const hits: GrepHit[] = [];
    for (const line of (out ?? "").split("\n")) {
      // "<sha>:<path>:<line>:<text>"
      const m = /^[0-9a-f]+:(.+?):(\d+):(.*)$/.exec(line);
      if (!m) continue;
      hits.push({ path: m[1]!, line: Number(m[2]), text: m[3]! });
      if (hits.length >= (opts.maxHits ?? 200)) break;
    }
    return hits;
  }

  accessor(baseSha: string, headSha: string): FileAccessor {
    const shaOf = (side: Side) => (side === "old" ? baseSha : headSha);
    return {
      read: (path, side) => this.show(shaOf(side), path),
      list: (side, dir) => this.lsTree(shaOf(side), dir ?? ""),
      grep: (pattern, side, opts) => this.grep(shaOf(side), pattern, opts),
    };
  }

  async repoContext(headSha: string): Promise<RepoContext> {
    const top = await this.lsTree(headSha);
    const ctx: RepoContext = { manifests: [], topLevelTree: [], primaryLanguages: [] };
    const readme = top.find((p) => /^readme(\.(md|rst|txt|adoc))?$/i.test(p));
    if (readme) {
      const text = await this.show(headSha, readme);
      if (text) ctx.readme = { path: readme, text: text.slice(0, 6000) };
    }
    for (const m of top.filter((p) => MANIFEST_FILES.has(p.toLowerCase())).slice(0, 6)) {
      const content = await this.show(headSha, m);
      if (content) ctx.manifests.push({ path: m, content: content.slice(0, 4000) });
    }
    const attrs = top.includes(".gitattributes")
      ? await this.show(headSha, ".gitattributes")
      : null;
    if (attrs) ctx.gitattributes = attrs;
    // depth-2 overview, capped
    const tree: string[] = [];
    for (const entry of top.slice(0, 60)) {
      tree.push(entry);
      const children = await this.lsTree(headSha, entry);
      for (const c of children.slice(0, 12)) tree.push(c);
    }
    ctx.topLevelTree = tree.slice(0, 300);
    return ctx;
  }
}

const MANIFEST_FILES = new Set([
  "package.json",
  "pyproject.toml",
  "setup.py",
  "requirements.txt",
  "go.mod",
  "cargo.toml",
  "gemfile",
  "composer.json",
  "pom.xml",
  "build.gradle",
  "build.gradle.kts",
  "pubspec.yaml",
  "mix.exs",
  "deno.json",
]);
