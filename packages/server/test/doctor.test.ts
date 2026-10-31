import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeRunner } from "@himyc/models";
import { DoctorReport } from "@himyc/schema";
import { Store } from "@himyc/store";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { doctor, Engine, recentCalls } from "../src";

const jsonl = (...lines: unknown[]) => `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`;

describe("recentCalls", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "himyc-logs-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const write = (name: string, content: string) => writeFileSync(join(dir, name), content);

  it("is empty when the log folder does not exist", () => {
    expect(recentCalls(join(dir, "missing"))).toEqual([]);
  });

  it("summarizes a finished call: stage, models, effort and timings", () => {
    write(
      "2026-10-01T10-00-00-000Z-triage_2.jsonl",
      jsonl(
        { args: ["-p", "--model", "opus", "--effort", "xhigh", "--output-format", "stream-json"] },
        { type: "system", subtype: "init", model: "claude-opus-5-5", t: 812 },
        { end: "ok", t: 30_500 },
      ),
    );
    expect(recentCalls(dir)).toEqual([
      {
        file: "2026-10-01T10-00-00-000Z-triage_2.jsonl",
        stage: "triage_2",
        startedAt: expect.any(String),
        outcome: "ok",
        model: "opus",
        servedModel: "claude-opus-5-5",
        effort: "xhigh",
        startedAfterMs: 812,
        durationMs: 30_500,
      },
    ]);
  });

  it("says why a call failed, at most 400 characters", () => {
    write(
      "2026-10-01T10-00-00-000Z-present_C1.jsonl",
      jsonl({ args: [] }, { end: `timeout: ${"x".repeat(1000)}`, t: 600_000 }),
    );
    const [call] = recentCalls(dir);
    expect(call).toMatchObject({ outcome: "error", durationMs: 600_000 });
    expect(call!.detail).toHaveLength(400);
    expect(call!.detail!.startsWith("timeout: ")).toBe(true);
    expect(call).not.toHaveProperty("model");
  });

  it("explains a call that never started answering, with what Claude Code printed", () => {
    write(
      "2026-10-01T10-00-00-000Z-structure.jsonl",
      jsonl(
        { args: ["--model", "sonnet"] },
        { silentForMs: 30_000 },
        { silentForMs: 61_400, stderrTail: "Please run /login" },
      ),
    );
    expect(recentCalls(dir)[0]).toMatchObject({
      stage: "structure",
      outcome: "unfinished",
      detail: "Claude Code never started answering (quiet for 61s) — Please run /login",
    });
  });

  it("says nothing extra about a quiet call that did start", () => {
    write(
      "2026-10-01T10-00-00-000Z-narrative.jsonl",
      jsonl({ args: [] }, { type: "system", subtype: "init", t: 5 }, { silentForMs: 90_000 }),
    );
    const [call] = recentCalls(dir);
    expect(call).toMatchObject({ outcome: "unfinished", startedAfterMs: 5 });
    expect(call).not.toHaveProperty("detail");
    expect(call).not.toHaveProperty("servedModel");
  });

  it("caps a served model name at 100 characters", () => {
    write(
      "2026-10-01T10-00-00-000Z-x.jsonl",
      jsonl({ args: [] }, { type: "system", subtype: "init", model: "m".repeat(500), t: 1 }),
    );
    expect(recentCalls(dir)[0]!.servedModel).toHaveLength(100);
  });

  it("lists the newest first, up to the limit, skipping other and unreadable files", () => {
    for (let i = 1; i <= 5; i++)
      write(`2026-10-0${i}T00-00-00-000Z-s${i}.jsonl`, jsonl({ args: [] }, { end: "ok", t: 1 }));
    write("2026-10-09T00-00-00-000Z-broken.jsonl", "{not json\n");
    write("notes.txt", "hello");
    mkdirSync(join(dir, "2026-10-08T00-00-00-000Z-dir.jsonl"));
    expect(recentCalls(dir, 4).map((c) => c.stage)).toEqual(["s5", "s4"]);
    expect(recentCalls(dir).map((c) => c.stage)).toEqual(["s5", "s4", "s3", "s2", "s1"]);
  });

  it("ignores a head line whose args are not a list", () => {
    write("2026-10-01T10-00-00-000Z-q.jsonl", jsonl({ args: "--model opus" }));
    expect(recentCalls(dir)[0]).toMatchObject({ stage: "q", outcome: "unfinished" });
    expect(recentCalls(dir)[0]).not.toHaveProperty("model");
  });
});

/**
 * doctor() spawns git and may spawn gh. PATH is narrowed to a folder holding
 * only a link to the real git, so the user's gh (and its credentials) are never
 * reached; GitHub tokens come from env overrides.
 */
describe.skipIf(process.platform === "win32")("doctor", () => {
  let bin: string;
  let saved: Record<string, string | undefined>;
  const gitPath = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();

  beforeEach(() => {
    bin = mkdtempSync(join(tmpdir(), "himyc-doctor-bin-"));
    symlinkSync(gitPath, join(bin, "git"));
    saved = {
      PATH: process.env.PATH,
      GITHUB_TOKEN: process.env.GITHUB_TOKEN,
      GH_TOKEN: process.env.GH_TOKEN,
    };
    process.env.PATH = bin;
    delete process.env.GITHUB_TOKEN;
    delete process.env.GH_TOKEN;
  });
  afterEach(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    rmSync(bin, { recursive: true, force: true });
  });

  class StatusRunner extends FakeRunner {
    constructor(private readonly s: Awaited<ReturnType<FakeRunner["status"]>>) {
      super(() => ({ text: "" }));
    }
    override async status() {
      return this.s;
    }
  }

  const engine = (runner = new FakeRunner(() => ({ text: "" }))) =>
    new Engine({ store: new Store(mkdtempSync(join(tmpdir(), "himyc-doctor-"))), runner });

  it("reports node, git, Claude Code and GitHub, and validates as a DoctorReport", async () => {
    process.env.GITHUB_TOKEN = "ghp_fake_for_test";
    const e = engine();
    const report = await doctor(e);
    expect(DoctorReport.parse(report)).toEqual(report);
    const byId = Object.fromEntries(report.checks.map((c) => [c.id, c]));
    expect(byId.node).toMatchObject({ ok: true, detail: `node ${process.versions.node}` });
    expect(byId.git).toMatchObject({ ok: true, detail: expect.stringMatching(/^git version /) });
    expect(byId.claude).toMatchObject({ ok: true, detail: "fake" });
    expect(byId.github).toEqual({
      id: "github",
      label: "GitHub",
      ok: true,
      detail: "token from env:GITHUB_TOKEN",
    });
    expect(report).toMatchObject({ dataDir: e.store.root, logDir: e.logDir, recentCalls: [] });
    // the token itself is never in the report
    expect(JSON.stringify(report)).not.toContain("ghp_fake_for_test");
  });

  it("says GitHub works without a token, for public repositories", async () => {
    const report = await doctor(engine());
    expect(report.checks.find((c) => c.id === "github")).toMatchObject({
      ok: true,
      detail: "no token — public repositories only, with a low rate limit",
    });
  });

  it("says how to fix a missing git", async () => {
    rmSync(join(bin, "git"));
    process.env.GH_TOKEN = "x";
    const git = (await doctor(engine())).checks.find((c) => c.id === "git");
    expect(git).toEqual({
      id: "git",
      label: "git",
      ok: false,
      detail: "git was not found",
      fix: "Install git and make sure it is on PATH.",
    });
  });

  it("fails the Claude Code check when logged out, passing on its fix and billing note", async () => {
    process.env.GH_TOKEN = "x";
    const report = await doctor(
      engine(
        new StatusRunner({
          available: true,
          authenticated: false,
          detail: "Not logged in",
          fix: "Run `claude` and log in.",
          billingNote: "Uses your Claude plan",
        }),
      ),
    );
    expect(report.checks.find((c) => c.id === "claude")).toEqual({
      id: "claude",
      label: "Claude Code",
      ok: false,
      detail: "Not logged in",
      fix: "Run `claude` and log in.",
    });
    expect(report.claude).toEqual({
      available: true,
      authenticated: false,
      detail: "Not logged in",
      billingNote: "Uses your Claude plan",
    });
  });

  it("passes the Claude Code check when the login can't be confirmed, but not when it's missing", async () => {
    process.env.GH_TOKEN = "x";
    const unknown = await doctor(
      engine(new StatusRunner({ available: true, authenticated: "unknown", detail: "?" })),
    );
    expect(unknown.checks.find((c) => c.id === "claude")!.ok).toBe(true);
    const missing = await doctor(
      engine(new StatusRunner({ available: false, authenticated: false, detail: "not found" })),
    );
    expect(missing.checks.find((c) => c.id === "claude")!.ok).toBe(false);
  });

  it("lists the engine's recent calls", async () => {
    process.env.GH_TOKEN = "x";
    const e = engine();
    mkdirSync(e.logDir, { recursive: true });
    writeFileSync(
      join(e.logDir, "2026-10-01T10-00-00-000Z-triage.jsonl"),
      jsonl({ args: [] }, { end: "ok", t: 1 }),
    );
    expect((await doctor(e)).recentCalls).toMatchObject([{ stage: "triage", outcome: "ok" }]);
  });
});
