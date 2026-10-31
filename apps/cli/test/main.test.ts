// `himyc` argument handling and exit codes (apps/cli/src/main.ts). main.ts runs
// the CLI when it is imported, so these spawn it as cli.test.ts does, and only
// for paths that end before any repository or model is touched.
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { EXPORT_HELP } from "../src/export";
import { SETTINGS_HELP } from "../src/settings";

const root = fileURLToPath(new URL("../../../", import.meta.url));

describe.skipIf(process.platform === "win32")("himyc arguments and exit codes", () => {
  let data: string;
  beforeEach(() => {
    data = mkdtempSync(join(tmpdir(), "himyc-main-"));
  });
  const himyc = (...args: string[]) =>
    spawnSync(
      process.execPath,
      [join(root, "node_modules/tsx/dist/cli.mjs"), join(root, "apps/cli/src/main.ts"), ...args],
      {
        encoding: "utf8",
        // a claude that can't run: nothing here may reach a model
        env: {
          ...process.env,
          NO_COLOR: "1",
          HIMYC_DATA_DIR: data,
          HIMYC_CLAUDE_BIN: "/nonexistent/claude",
        },
        timeout: 60_000,
      },
    );

  it("prints the help and fails without arguments, succeeds when asked for it", () => {
    const none = himyc();
    expect(none.status).toBe(1);
    expect(none.stdout).toMatch(/^How I Met Your Change — understand a commit/);
    expect(none.stdout).toContain("himyc settings");
    for (const flag of ["--help", "-h"]) {
      const help = himyc(flag);
      expect(help.status).toBe(0);
      expect(help.stdout).toBe(none.stdout);
    }
    // --help wins over a story input
    expect(himyc("HEAD", "--help").status).toBe(0);
  });

  it("prints the settings and export help on their own", () => {
    const settings = himyc("settings", "--help");
    expect(settings.status).toBe(0);
    expect(settings.stdout).toBe(SETTINGS_HELP);
    const exp = himyc("export");
    expect(exp.status).toBe(1);
    expect(exp.stderr).toBe(EXPORT_HELP);
  });

  it("refuses a port that isn't one", () => {
    for (const port of ["abc", "0", "65536", "80.5"]) {
      const r = himyc("ls", "--port", port);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain(`✗ Not a port number: ${port}`);
      expect(r.stderr).not.toContain("Unexpected error");
    }
    expect(himyc("ls", "--port", "65535").status).toBe(0);
  });

  it("lists an empty library, and has no usage to show for it", () => {
    const ls = himyc("ls");
    expect(ls.status).toBe(0);
    expect(ls.stdout).toBe(
      "No stories yet. Tell one with: himyc <pull request, commit or range>\n",
    );
    const usage = himyc("usage");
    expect(usage.status).toBe(1);
    expect(usage.stderr).toBe(
      "\n✗ No stories yet\n  `himyc ls` lists your stories; give the start of one's id.\n",
    );
  });

  it("refuses an unknown model or effort before reading the change", () => {
    const effort = himyc("HEAD", "--effort", "extreme");
    expect(effort.status).toBe(1);
    expect(effort.stderr).toContain("✗ Unknown model or effort");
    expect(effort.stderr).toContain("  Effort is one of low, medium, high, xhigh, max;");
    expect(effort.stderr).not.toContain("Reading");
    const model = himyc("HEAD", "--model", "has spaces");
    expect(model.status).toBe(1);
    expect(model.stderr).toContain("✗ Unknown model or effort");
    const haiku = himyc("HEAD", "--model", "claude-haiku-4-5");
    expect(haiku.status).toBe(1);
    expect(haiku.stderr).toContain("✗ claude-haiku-4-5 is not used by this app\n  Choose Opus");
  });

  // parseArgs throws a TypeError for an unknown flag or a missing value, and
  // main.ts reports any non-EngineError as an unexpected error with its stack
  it.fails("explains an unknown flag without a stack trace", () => {
    // today: "✗ Unexpected error: TypeError [ERR_PARSE_ARGS_UNKNOWN_OPTION] …" and exit 2
    const r = himyc("ls", "--colour");
    expect(r.stderr).not.toContain("Unexpected error");
    expect(r.status).toBe(1);
  });
});
