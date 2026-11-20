import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FixtureRepo } from "@himyc/fixtures";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GitRunner, gitAuthHeader } from "../src";

const posix = process.platform !== "win32";

describe("GitRunner", () => {
  let repo: FixtureRepo;
  let scratch: string;
  const git = new GitRunner();

  beforeAll(() => {
    repo = new FixtureRepo();
    repo.git("config", "user.name", "Ada Lovelace");
    repo.git("config", "user.email", "ada@example.com");
    repo.commit("base", { "a.txt": "hello\n" });
    scratch = mkdtempSync(join(tmpdir(), "himyc-git-runner-"));
  });
  afterAll(() => {
    repo.dispose();
    rmSync(scratch, { recursive: true, force: true });
  });

  it("returns stdout as text, or raw bytes when asked", async () => {
    expect(await git.run(["cat-file", "-p", "HEAD:a.txt"], { cwd: repo.dir })).toBe("hello\n");
    const buf = await git.run(["cat-file", "blob", "HEAD:a.txt"], { cwd: repo.dir, binary: true });
    expect(Buffer.isBuffer(buf)).toBe(true);
    expect(buf!.toString()).toBe("hello\n");
  });

  it("pipes input to stdin", async () => {
    const out = await git.run(["hash-object", "--stdin"], { cwd: repo.dir, input: "hello\n" });
    expect(out!.trim()).toBe("ce013625030ba8dba906f756967f9e9ca394464a");
  });

  it("returns null for a failure when allowFailure is set", async () => {
    expect(
      await git.run(["rev-parse", "--verify", "--quiet", "nope^{commit}"], {
        cwd: repo.dir,
        allowFailure: true,
      }),
    ).toBeNull();
  });

  it("throws GIT_FAILED with the exit code and stderr", async () => {
    await expect(
      git.run(["rev-parse", "--verify", "nope"], { cwd: repo.dir }),
    ).rejects.toMatchObject({
      code: "GIT_FAILED",
      message: expect.stringMatching(/^git rev-parse --verify nope failed: fatal/),
      details: { exitCode: 128 },
    });
  });

  it("redacts credentials from the failed command and from stderr", async () => {
    const secretUrl = "https://user:hunter2-secret@example.invalid/x.git";
    const err = await git
      .run(["rev-parse", "--verify", secretUrl], {
        cwd: repo.dir,
        authHeader: gitAuthHeader("ghs_tokentokentokentoken"),
      })
      .catch((e: unknown) => e as Error);
    expect(err).toMatchObject({ code: "GIT_FAILED" });
    const message = (err as Error).message;
    expect(message).not.toContain("hunter2-secret");
    expect(message).not.toContain("user:");
    expect(message).not.toContain(
      Buffer.from("x-access-token:ghs_").toString("base64").slice(0, 12),
    );
    expect(message).toContain("https://***@example.invalid/x.git");
  });

  it("reports a missing git binary as GIT_MISSING", async () => {
    await expect(
      new GitRunner(join(scratch, "no-such-git")).run(["status"], { cwd: repo.dir }),
    ).rejects.toMatchObject({ code: "GIT_MISSING", hint: expect.stringContaining("Install git") });
  });

  it("reports an aborted run as CANCELLED", async () => {
    const ctl = new AbortController();
    ctl.abort();
    await expect(git.run(["status"], { cwd: repo.dir, signal: ctl.signal })).rejects.toMatchObject({
      code: "CANCELLED",
    });
  });

  it.skipIf(!posix)("kills a command that runs past its timeout", async () => {
    const slow = join(scratch, "slow-git");
    writeFileSync(slow, "#!/bin/sh\nexec sleep 10\n");
    chmodSync(slow, 0o755);
    const started = Date.now();
    await expect(
      new GitRunner(slow).run(["status"], { cwd: repo.dir, timeoutMs: 100 }),
    ).rejects.toMatchObject({ code: "GIT_FAILED", details: { exitCode: null } });
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it.skipIf(!posix)("never runs the repository's hooks", async () => {
    const marker = join(scratch, "hook-ran");
    const hook = join(repo.dir, ".git", "hooks", "pre-commit");
    writeFileSync(hook, `#!/bin/sh\ntouch "${marker}"\n`);
    chmodSync(hook, 0o755);
    // sanity: plain git does run it
    repo.git("commit", "-q", "--allow-empty", "-m", "plain");
    expect(existsSync(marker)).toBe(true);
    rmSync(marker);

    await git.run(["commit", "-q", "--allow-empty", "-m", "via runner"], { cwd: repo.dir });
    expect(existsSync(marker)).toBe(false);
    rmSync(hook);
  });

  it.skipIf(!posix)("never runs a configured fsmonitor program", async () => {
    const marker = join(scratch, "fsmonitor-ran");
    const prog = join(scratch, "fsmonitor.sh");
    writeFileSync(prog, `#!/bin/sh\ntouch "${marker}"\n`);
    chmodSync(prog, 0o755);
    repo.git("config", "core.fsmonitor", prog);
    try {
      await git.run(["status", "--porcelain"], { cwd: repo.dir });
      expect(existsSync(marker)).toBe(false);
    } finally {
      repo.git("config", "--unset", "core.fsmonitor");
    }
  });

  const withExternalDiff = async (args: string[]) => {
    const marker = join(scratch, "extdiff-ran");
    const prog = join(scratch, "extdiff.sh");
    writeFileSync(prog, `#!/bin/sh\ntouch "${marker}"\n`);
    chmodSync(prog, 0o755);
    repo.git("config", "diff.external", prog);
    writeFileSync(join(repo.dir, "a.txt"), "changed\n");
    try {
      const out = await git.run(args, { cwd: repo.dir });
      return { out, ran: existsSync(marker) };
    } finally {
      repo.git("config", "--unset", "diff.external");
      repo.git("checkout", "--", "a.txt");
      rmSync(marker, { force: true });
    }
  };

  it.skipIf(!posix)(
    "never runs a repository's external diff driver (with --no-ext-diff)",
    async () => {
      const { out, ran } = await withExternalDiff(["diff", "--no-ext-diff"]);
      expect(out).toContain("+changed");
      expect(ran).toBe(false);
    },
  );

  // BUG (latent): BASE_CONFIG's `-c diff.external=` does not unset the driver,
  // it sets it to "" — git then fails with "cannot run : No such file or
  // directory" on any diff/show/log -p that lacks --no-ext-diff, even in a
  // repository with no diff.external at all. GitRepo.diff passes
  // --no-ext-diff, so no current caller is affected.
  it.fails("runs a plain `git diff` (no --no-ext-diff) without failing", async () => {
    writeFileSync(join(repo.dir, "a.txt"), "changed\n");
    try {
      const out = await git.run(["diff"], { cwd: repo.dir });
      expect(out).toContain("+changed");
    } finally {
      repo.git("checkout", "--", "a.txt");
    }
  });
});
