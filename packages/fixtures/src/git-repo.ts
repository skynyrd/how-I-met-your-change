import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

// Characters Windows forbids in file names. Paths using them skip the
// working tree and go straight into the index, so fixtures stay portable.
const WINDOWS_FORBIDDEN = /[<>:"|?*]/;

export type FileSpec = string | Buffer | { content: string | Buffer; mode?: number } | null;

/**
 * A throwaway git repository for tests (Epic 14 "local fixture git repo builder").
 * Deterministic author/committer identity and dates so SHAs are stable.
 */
export class FixtureRepo {
  readonly dir: string;
  private tick = 0;

  constructor(dir?: string) {
    this.dir = dir ?? mkdtempSync(join(tmpdir(), "himyc-fixture-"));
    this.git("init", "-q", "-b", "main");
    this.git("config", "core.autocrlf", "false");
    this.git("config", "commit.gpgsign", "false");
  }

  git(...args: string[]): string {
    return this.exec(args);
  }

  private exec(args: string[], input?: string | Buffer): string {
    const date = `2026-01-01T00:00:${String(this.tick).padStart(2, "0")}Z`;
    return execFileSync("git", args, {
      cwd: this.dir,
      encoding: "utf8",
      input,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Ada Lovelace",
        GIT_AUTHOR_EMAIL: "ada@example.com",
        GIT_COMMITTER_NAME: "Ada Lovelace",
        GIT_COMMITTER_EMAIL: "ada@example.com",
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_DATE: date,
        GIT_CONFIG_NOSYSTEM: "1",
      },
    });
  }

  /** Write/delete files (null deletes) and commit. Returns the new commit SHA. */
  commit(message: string, files: Record<string, FileSpec>): string {
    for (const [path, spec] of Object.entries(files)) {
      const full = join(this.dir, path);
      if (spec === null) {
        this.git("rm", "-q", "--", path);
        continue;
      }
      mkdirSync(dirname(full), { recursive: true });
      const { content, mode } =
        typeof spec === "string" || Buffer.isBuffer(spec)
          ? { content: spec, mode: undefined }
          : spec;
      if (process.platform === "win32" && WINDOWS_FORBIDDEN.test(path)) {
        const blob = this.exec(["hash-object", "-w", "--stdin"], content).trim();
        const fileMode = mode !== undefined && mode & 0o111 ? "100755" : "100644";
        this.git("update-index", "--add", "--cacheinfo", `${fileMode},${blob},${path}`);
        continue;
      }
      writeFileSync(full, content);
      if (mode !== undefined) chmodSync(full, mode);
      this.git("add", "--", path);
      // chmod is a no-op on Windows; record the executable bit in the index directly.
      if (mode !== undefined)
        this.git("update-index", `--chmod=${mode & 0o111 ? "+" : "-"}x`, "--", path);
    }
    this.tick++;
    this.git("commit", "-q", "--allow-empty", "-m", message);
    return this.head();
  }

  rename(from: string, to: string) {
    mkdirSync(dirname(join(this.dir, to)), { recursive: true });
    this.git("mv", from, to);
  }

  head(): string {
    return this.git("rev-parse", "HEAD").trim();
  }

  /** `git diff` in the format the engine uses. */
  diff(base: string, head: string): string {
    return this.git(
      "-c",
      "core.quotePath=false",
      "diff",
      "--find-renames",
      "--full-index",
      "--no-color",
      "--no-ext-diff",
      base,
      head,
    );
  }

  dispose() {
    rmSync(this.dir, { recursive: true, force: true });
  }
}
