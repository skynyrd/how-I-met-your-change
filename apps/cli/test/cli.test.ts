import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FixtureRepo, SMART_FAKE_CLAUDE } from "@himyc/fixtures";
import { ChangeStory } from "@himyc/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const FAKE = SMART_FAKE_CLAUDE;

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
  let firstId: string;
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
        // biome-ignore lint/suspicious/noTemplateCurlyInString: the code under test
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
    // the change, the models that will read it (with versions) and its size, as in the browser
    expect(r.stderr).toMatch(/ {2}Change {9}\S+@[0-9a-f]{7} · Make a configurable/);
    expect(r.stderr).toContain("  Sent to        Opus 5.5 for the analysis, writing and sorting");
    expect(r.stderr).toMatch(/ {2}Size {11}[\d,]+ changed lines? to read/);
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
    firstId = story.id;
    expect(story.status).toBe("complete");
    expect(story.concepts).toHaveLength(1);
    expect(story.otherChanges.map((g) => g.category).sort()).toEqual(["formatting", "lockfile"]);
    expect(story.contextFiles.length).toBe(1); // the investigation read a file through MCP
    expect(r.stderr).toContain("Looking around the repository");
    expect(r.stderr).toContain("read file src/a.ts (head)");
    // stage lines name the model that answered, with its version
    expect(r.stderr).toMatch(/1 meaningful, 0 supporting, 2 other · Opus 5\.5/);
    expect(r.stderr).not.toContain("Haiku"); // never used
    expect(r.stderr).toContain("1 concept · Opus 5.5");
    expect(story.provenance.stages.every((s) => s.servedModel)).toBe(true);
    // every diff block of the step has a walkthrough note, and nothing was "too long"
    const hunks = story.concepts[0]!.unitIds.length;
    expect(story.concepts[0]!.presentation.annotations).toHaveLength(hunks);
    expect(story.warnings).toEqual([]);
    const tasks = readFileSync(log, "utf8").trim().split("\n");
    expect(tasks).toHaveLength(6); // triage, investigate, structure, narrative, present, synthesis
  });

  it("shows what each model call used", () => {
    const r = himyc(["usage", firstId.slice(0, 8)], { HIMYC_DATA_DIR: data });
    expect(r.status).toBe(0);
    const lines = r.stdout.split("\n");
    expect(lines.find((l) => l.startsWith("call"))).toMatch(
      /^call\s+model\s+effort\s+input\s+cached\s+output\s+turns$/,
    );
    // the investigation used tools, so it took more than one round trip
    expect(lines.find((l) => l.startsWith("investigate"))).toMatch(/Opus 5\.5 .* 2$/);
    expect(lines.find((l) => l.startsWith("triage"))).toContain("Opus 5.5");
    expect(r.stdout).toContain("6 model calls");
    expect(r.stdout).toMatch(
      /Model use: [\d.]+k? tokens in \(\d+% read from cache\) · [\d.]+k? out/,
    );
    const missing = himyc(["usage", "ffffffff"], { HIMYC_DATA_DIR: data });
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("No story “ffffffff” in your library");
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
    expect(r.stdout).not.toContain("Model use:"); // nothing was paid for
    const usage = himyc(["usage"], { HIMYC_DATA_DIR: data }); // the latest story
    expect(usage.stdout).toContain("from the stage cache, free");
    expect(usage.stdout).toContain("0 model calls (6 served from the stage cache)");
    expect(usage.stdout).not.toContain("reported no token counts");
    expect(r.stdout).toContain("Written by Opus 5.5 · sorted by Opus 5.5"); // kept from the cache
    const ls = himyc(["ls"], { HIMYC_DATA_DIR: data });
    expect(ls.stdout).toContain("complete");
    // a line tells stories apart: the repository, the change and the models
    expect(ls.stdout).toContain(basename(repo.dir));
    expect(ls.stdout).toMatch(/commit [0-9a-f]{7}/);
    expect(ls.stdout).toContain("Opus 5.5");
  });

  it("says which call took too long, with which model, and what Claude Code was doing", () => {
    const r = himyc([repo.dir, "--yes", "--json"], {
      HIMYC_CLAUDE_BIN: FAKE,
      HIMYC_DATA_DIR: mkdtempSync(join(tmpdir(), "himyc-cli-hang-")),
      HIMYC_FAKE_HANG: "triage",
      HIMYC_CALL_TIMEOUT_MS: "1500",
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/✗ Claude Code took too long to answer: no answer after \ds/);
    expect(r.stderr).toMatch(/Call: +Sorting the changes, batch 1/);
    expect(r.stderr).toMatch(/Model: +Opus 5\.5/);
    expect(r.stderr).toMatch(
      /What it was doing: +.*; Claude Code retried the API 2 times \(overloaded_error 529\)/,
    );
    expect(r.stderr).toContain("Claude Code said:  API Error: 529 overloaded_error, retrying");
    expect(r.stderr).toMatch(/Log: +\S+triage_1\.jsonl/);
    expect(r.stderr).toContain("Anthropic's API was busy or limiting requests");
  });

  it("keeps one set of models for every story, and never Haiku", () => {
    const home = mkdtempSync(join(tmpdir(), "himyc-cli-settings-"));
    const set = himyc(["settings", "--effort", "xhigh", "--sorting-model", "sonnet"], {
      HIMYC_DATA_DIR: home,
    });
    expect(set.status).toBe(0);
    expect(set.stdout).toMatch(/Analysis and writing +Opus 5\.5 · xhigh effort/);
    expect(set.stdout).toMatch(/Sorting the changes +Sonnet 5\.5 · Claude Code's default effort/);
    expect(set.stdout).toMatch(
      /Answering questions +Opus 5\.5 · xhigh effort +\(same as analysis and writing\)/,
    );
    // the next story uses them, without any flag
    const r = himyc([repo.dir], { HIMYC_CLAUDE_BIN: FAKE, HIMYC_DATA_DIR: home });
    expect(r.stderr).toContain(
      "Sent to        Opus 5.5 at xhigh effort for the analysis and writing; Sonnet 5.5 for sorting the changes",
    );
    const haiku = himyc(["settings", "--sorting-model", "haiku"], { HIMYC_DATA_DIR: home });
    expect(haiku.status).toBe(1);
    expect(haiku.stderr).toContain("haiku is not used by this app");
    // tests are not explained unless asked
    expect(set.stdout).toContain("Explain the tests     off");
    const tests = himyc(["settings", "--explain-tests", "on"], { HIMYC_DATA_DIR: home });
    expect(tests.stdout).toContain("Explain the tests     on");
    const bad = himyc(["settings", "--explain-tests", "maybe"], { HIMYC_DATA_DIR: home });
    expect(bad.status).toBe(1);
    const reset = himyc(["settings", "--reset"], { HIMYC_DATA_DIR: home });
    expect(reset.stdout).toMatch(/Sorting the changes +Opus 5\.5/);
    expect(reset.stdout).toContain("Explain the tests     off");
  });

  it("saves stories in the folder you choose, takes them along, and says what is wrong", () => {
    const home = mkdtempSync(join(tmpdir(), "himyc-cli-folder-"));
    const where = join(mkdtempSync(join(tmpdir(), "himyc-cli-library-")), "my stories");
    const env = { HIMYC_CLAUDE_BIN: FAKE, HIMYC_DATA_DIR: home };
    const told = himyc([repo.dir, "--yes", "--json"], env);
    expect(told.status).toBe(0);
    const id = ChangeStory.parse(JSON.parse(told.stdout)).id;

    const shown = himyc(["settings"], env);
    expect(shown.stdout).toContain(`Stories folder        ${join(home, "stories")}  (the default)`);
    expect(shown.stdout).toMatch(/\n {22}1 story\n/);
    expect(shown.stdout).toContain("Export file names     {repo}-{change}-story  (the default)");
    expect(shown.stdout).toMatch(/for example shop-pr482-story\.html\n/);

    // a folder and a name: the story goes along, and the library is read from there
    const set = himyc(["settings", "--stories-dir", where, "--export-name", "{repo}-{title}"], env);
    expect(set.status).toBe(0);
    expect(set.stdout).toContain(`Moved 1 story to ${where}`);
    expect(set.stdout).toContain(`Stories folder        ${where}\n`);
    expect(set.stdout).toContain("Export file names     {repo}-{title}\n");
    expect(set.stdout).toContain("for example shop-add-checkout-retries.html");
    expect(readdirSync(where)).toContain(id);
    expect(existsSync(join(home, "stories", id))).toBe(false);
    expect(himyc(["ls"], env).stdout).toContain("complete");
    // a story told now is saved there too (its stages come from the cache, so it is free)
    expect(himyc([repo.dir, "--yes", "--json"], env).status).toBe(0);
    expect(readdirSync(where).filter((n) => n !== "index.json")).toEqual([id]);

    // --reset is for the models: the folder and the names stay
    const reset = himyc(["settings", "--reset"], env);
    expect(reset.stdout).toContain(`Stories folder        ${where}\n`);
    expect(reset.stdout).toContain("Export file names     {repo}-{title}\n");

    // back to the defaults; --no-move leaves the stories where they are
    const back = himyc(
      ["settings", "--stories-dir", "default", "--export-name", "default", "--no-move"],
      env,
    );
    expect(back.status).toBe(0);
    expect(back.stdout).not.toContain("Moved");
    expect(back.stdout).toContain(`Stories folder        ${join(home, "stories")}  (the default)`);
    expect(back.stdout).toMatch(/\n {22}0 stories\n/);
    expect(back.stdout).toContain("Export file names     {repo}-{change}-story  (the default)");
    expect(readdirSync(where)).toContain(id);
    const again = himyc(["settings", "--stories-dir", where], env);
    expect(again.stdout).toMatch(/\n {22}1 story\n/);

    // what can't be used is refused in words, and nothing changes
    const bad = (args: string[]) => himyc(["settings", ...args], env);
    const relative = bad(["--stories-dir", "relative/folder"]);
    expect(relative.status).toBe(1);
    expect(relative.stderr).toContain("“relative/folder” is not a full path");
    const name = bad(["--stories-dir", join(home, "elsewhere"), "--export-name", "{owner}"]);
    expect(name.status).toBe(1);
    expect(name.stderr).toContain("--export-name: “{owner}” is not a part of a name");
    expect(existsSync(join(home, "elsewhere"))).toBe(false);
    expect(bad(["--export-name", "plain"]).stderr).toContain("Use at least one part");
    const noMove = bad(["--no-move"]);
    expect(noMove.status).toBe(1);
    expect(noMove.stderr).toContain("--no-move goes with --stories-dir");
    expect(bad([]).stdout).toContain(`Stories folder        ${where}\n`);
    expect(bad(["--help"]).stdout).toContain("--stories-dir <folder|default>");
  });

  it("watches folders for exported pages", () => {
    const home = mkdtempSync(join(tmpdir(), "himyc-cli-watch-"));
    const downloads = mkdtempSync(join(tmpdir(), "himyc-cli-downloads-"));
    const none = himyc(["settings"], { HIMYC_DATA_DIR: home });
    expect(none.stdout).toContain(
      "Exported pages from   no folder (himyc settings --watch <folder>)",
    );
    const watch = himyc(["settings", "--watch", `${downloads}/`], { HIMYC_DATA_DIR: home });
    expect(watch.status).toBe(0);
    expect(watch.stdout).toContain(`Exported pages from\n  ${downloads}\n`);
    const missing = himyc(["settings", "--watch", join(downloads, "nope")], {
      HIMYC_DATA_DIR: home,
    });
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain(`No folder at ${join(downloads, "nope")}`);
    const other = himyc(["settings", "--unwatch", join(downloads, "nope")], {
      HIMYC_DATA_DIR: home,
    });
    expect(other.stderr).toContain("is not watched");
    const unwatch = himyc(["settings", "--unwatch", downloads], { HIMYC_DATA_DIR: home });
    expect(unwatch.status).toBe(0);
    expect(unwatch.stdout).toContain("Exported pages from   no folder");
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
