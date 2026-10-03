import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FixtureRepo } from "@himyc/fixtures";
import { ChangeStory } from "@himyc/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const FAKE = fileURLToPath(new URL("./smart-fake-claude.mjs", import.meta.url));

function himyc(args: string[], env: Record<string, string>) {
  return spawnSync(
    process.execPath,
    [join(root, "node_modules/tsx/dist/cli.mjs"), join(root, "apps/cli/src/main.ts"), ...args],
    {
      encoding: "utf8",
      env: { ...process.env, NO_COLOR: "1", ...env },
      timeout: 60_000,
    },
  );
}

describe.skipIf(process.platform === "win32")("himyc CLI end to end (smart fake claude)", () => {
  let repo: FixtureRepo;
  let data: string;
  let log: string;
  beforeAll(() => {
    repo = new FixtureRepo();
    repo.commit("base", {
      "src/a.ts": "export const a = 1;\n",
      "src/b.ts": "export const b = {x:1};\n",
      "yarn.lock": "x\n",
    });
    repo.commit("Make a configurable\n\nAllow overriding a.", {
      "src/a.ts": [
        "export function readA(env = process.env) {",
        "  const raw = env.A;",
        "  if (raw === undefined) return 1;",
        "  const n = Number(raw);",
        "  if (Number.isNaN(n)) throw new Error(`A must be a number, got ${raw}`);",
        "  return n;",
        "}",
        "",
        "export const a = readA();",
        "",
      ].join("\n"),
      "src/b.ts": "export const b = { x: 1 };\n",
      "yarn.lock": "y\n",
    });
    data = mkdtempSync(join(tmpdir(), "himyc-cli-"));
    log = join(data, "calls.log");
  });
  afterAll(() => repo.dispose());

  it("refuses to send code without consent in a non-interactive shell", () => {
    const r = himyc([repo.dir], { HIMYC_CLAUDE_BIN: FAKE, HIMYC_DATA_DIR: data });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("This story will send code to Anthropic");
    expect(r.stderr).toContain("Never sent     1 generated/lock/vendored/binary file");
    expect(r.stderr).toContain("Re-run with --yes");
  });

  it("generates and saves a valid story", () => {
    const r = himyc([repo.dir, "--yes", "--json"], {
      HIMYC_CLAUDE_BIN: FAKE,
      HIMYC_DATA_DIR: data,
      HIMYC_FAKE_LOG: log,
    });
    expect(r.stderr).not.toContain("Unexpected error");
    expect(r.status).toBe(0);
    const story = ChangeStory.parse(JSON.parse(r.stdout));
    expect(story.status).toBe("complete");
    expect(story.concepts).toHaveLength(1);
    expect(story.otherChanges.map((g) => g.category).sort()).toEqual(["formatting", "lockfile"]);
    expect(story.contextFiles.length).toBe(1); // the investigation read a file through MCP
    expect(r.stderr).toContain("Looking around the repository");
    expect(r.stderr).toContain("read file src/a.ts (head)");
    const tasks = readFileSync(log, "utf8").trim().split("\n");
    expect(tasks).toHaveLength(6); // triage, investigate, structure, narrative, present, synthesis
  });

  it("reuses cached stages and lists saved stories", () => {
    const before = readFileSync(log, "utf8").trim().split("\n").length;
    const r = himyc([repo.dir, "--yes"], {
      HIMYC_CLAUDE_BIN: FAKE,
      HIMYC_DATA_DIR: data,
      HIMYC_FAKE_LOG: log,
    });
    expect(r.status).toBe(0);
    expect(readFileSync(log, "utf8").trim().split("\n").length).toBe(before);
    expect(r.stdout).toContain("01  The problem");
    expect(r.stdout).toContain("Other changes");
    expect(r.stdout).toContain("0 model calls");
    const ls = himyc(["ls"], { HIMYC_DATA_DIR: data });
    expect(ls.stdout).toContain("complete");
  });

  it("explains a missing Claude Code", () => {
    const r = himyc([repo.dir, "--yes"], {
      HIMYC_CLAUDE_BIN: "/nonexistent/claude",
      HIMYC_DATA_DIR: data,
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("Claude Code is not installed");
  });
});
