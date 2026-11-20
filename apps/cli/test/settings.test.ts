// In-process tests of `himyc settings` (apps/cli/src/settings.ts). The data
// directory is always a temp folder: never the real one under the home folder.
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { EngineError, type ModelSettings } from "@himyc/schema";
import { Engine } from "@himyc/server";
import { Store } from "@himyc/store";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { changedSettings, renderSettings, SETTINGS_HELP, settingsCommand } from "../src/settings";

/** The EngineError a call throws, to check its message and hint. */
function thrown(fn: () => unknown): EngineError {
  try {
    fn();
  } catch (e) {
    if (e instanceof EngineError) return e;
    throw e;
  }
  throw new Error("expected an EngineError");
}

describe("changedSettings", () => {
  const saved: ModelSettings = {
    main: { model: "opus", effort: "high" },
    light: { model: "sonnet" },
    questions: { effort: "low" },
  };

  it("keeps everything no flag mentions, and doesn't change what was saved", () => {
    const before = structuredClone(saved);
    expect(changedSettings(saved, {})).toEqual(saved);
    const next = changedSettings(saved, { effort: "max" });
    expect(next).toEqual({ ...saved, main: { model: "opus", effort: "max" } });
    expect(saved).toEqual(before);
  });

  it("goes back to the defaults with --reset, whatever else is given", () => {
    expect(changedSettings(saved, { reset: true, model: "fable" })).toEqual({});
  });

  it("sets each group from its own flags", () => {
    expect(
      changedSettings(
        {},
        {
          model: "claude-opus-5-5",
          "sorting-model": "sonnet",
          "sorting-effort": "medium",
          "questions-model": "fable",
          "questions-effort": "xhigh",
        },
      ),
    ).toEqual({
      main: { model: "claude-opus-5-5" },
      light: { model: "sonnet", effort: "medium" },
      questions: { model: "fable", effort: "xhigh" },
    });
  });

  it("clears a model with same or default, and an effort with default", () => {
    expect(changedSettings(saved, { "sorting-model": "same" })).toEqual({
      main: saved.main,
      questions: saved.questions,
    });
    expect(changedSettings(saved, { model: "default" })).toEqual({
      ...saved,
      main: { effort: "high" },
    });
    expect(changedSettings(saved, { "questions-effort": "default" })).toEqual({
      main: saved.main,
      light: saved.light,
    });
    // a group left with neither a model nor an effort is dropped
    expect(changedSettings(saved, { model: "same", effort: "default" })).toEqual({
      light: saved.light,
      questions: saved.questions,
    });
  });

  it("refuses what isn't a model name, naming the flag in the hint", () => {
    const e = thrown(() => changedSettings({}, { "sorting-model": "opus 5" }));
    expect(e.code).toBe("INPUT_INVALID");
    expect(e.message).toBe("Not a model name: opus 5");
    expect(e.hint).toContain("--sorting-model takes an alias");
    expect(thrown(() => changedSettings({}, { model: "" })).hint).toContain("--model takes");
    expect(thrown(() => changedSettings({}, { model: "x".repeat(101) })).message).toMatch(
      /^Not a model name/,
    );
  });

  it("refuses the models this app never uses, in any spelling", () => {
    for (const m of ["haiku", "HAIKU", "claude-haiku-4-5-20251001"]) {
      const e = thrown(() => changedSettings({}, { "questions-model": m }));
      expect(e.message).toBe(`${m} is not used by this app`);
      expect(e.hint).toBe("Choose Opus, Sonnet or Fable.");
    }
  });

  it("refuses an unknown effort, naming the flag in the hint", () => {
    const e = thrown(() => changedSettings({}, { "questions-effort": "extreme" }));
    expect(e.message).toBe("Not an effort: extreme");
    expect(e.hint).toBe("--questions-effort is one of low, medium, high, xhigh, max, or default.");
    expect(thrown(() => changedSettings({}, { effort: "High" })).hint).toContain("--effort is");
    expect(thrown(() => changedSettings({}, { "sorting-effort": "" })).hint).toContain(
      "--sorting-effort is",
    );
  });
});

describe("renderSettings and settingsCommand", () => {
  let data: string;
  let engine: Engine;
  let stdout: string[];

  beforeEach(() => {
    data = mkdtempSync(join(tmpdir(), "himyc-settings-unit-"));
    engine = new Engine({ store: new Store(data) });
    stdout = [];
    vi.spyOn(process.stdout, "write").mockImplementation((s) => {
      stdout.push(String(s));
      return true;
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const saved = () => JSON.parse(readFileSync(join(data, "settings.json"), "utf8"));

  it("shows the defaults: Opus everywhere, Claude Code's effort, tests off, no folder", () => {
    expect(renderSettings(engine)).toBe(
      [
        "Models for every story and question",
        "  Analysis and writing  Opus 5.5 · Claude Code's default effort",
        "  Sorting the changes   Opus 5.5 · Claude Code's default effort  (same as analysis and writing)",
        "  Answering questions   Opus 5.5 · Claude Code's default effort  (same as analysis and writing)",
        "",
        "Explain the tests     off (tests are set aside under Other changes)",
        "",
        `Stories folder        ${join(data, "stories")}  (the default)`,
        "                      0 stories",
        "Export file names     {repo}-{change}-story  (the default)",
        "                      for example shop-pr482-story.html",
        "",
        "Exported pages from   no folder (himyc settings --watch <folder>)",
        "",
        "Change them with himyc settings --help, or on the Settings page of the reader.",
        "",
      ].join("\n"),
    );
  });

  it("saves the flags, prints the result and returns 0", () => {
    expect(
      settingsCommand(engine, {
        model: "sonnet",
        effort: "max",
        "questions-model": "fable",
        "explain-tests": "on",
      }),
    ).toBe(0);
    const text = stdout.join("");
    expect(text).toBe(renderSettings(engine));
    expect(text).toMatch(/Analysis and writing +Sonnet 5\.5 · max effort\n/);
    // sorting follows the analysis model, at its effort
    expect(text).toMatch(
      /Sorting the changes +Sonnet 5\.5 · max effort {2}\(same as analysis and writing\)\n/,
    );
    // a group with its own model doesn't take the analysis effort, and isn't "the same"
    expect(text).toMatch(/Answering questions +Fable[^\n]*· Claude Code's default effort\n/);
    expect(text).toContain("Explain the tests     on\n");
    expect(saved().models).toEqual({
      main: { model: "sonnet", effort: "max" },
      questions: { model: "fable" },
    });
    expect(saved().explainTests).toBe(true);
  });

  it("doesn't write the model settings when no model flag is given", () => {
    const save = vi.spyOn(engine, "saveModelSettings");
    settingsCommand(engine, {});
    settingsCommand(engine, { "explain-tests": "off" });
    expect(save).not.toHaveBeenCalled();
    expect(engine.settings().explainTests).toBe(false);
  });

  it("refuses --explain-tests other than on or off, and saves nothing", () => {
    const e = thrown(() => settingsCommand(engine, { "explain-tests": "yes", model: "sonnet" }));
    expect(e.message).toBe("--explain-tests is on or off, not yes");
    expect(engine.settings().models).toEqual({});
    expect(stdout).toEqual([]);
  });

  it("resets the models and the tests, but keeps the watched folders", () => {
    const folder = mkdtempSync(join(tmpdir(), "himyc-settings-watch-"));
    settingsCommand(engine, { model: "sonnet", "explain-tests": "on", watch: folder });
    stdout.length = 0;
    settingsCommand(engine, { reset: true });
    expect(engine.settings().models).toEqual({});
    expect(engine.settings().explainTests).toBe(false);
    expect(engine.settings().exportFolders).toEqual([folder]);
    expect(stdout.join("")).toContain(`Exported pages from\n  ${folder}\n`);
  });

  it("--reset wins over --explain-tests on in the same command", () => {
    settingsCommand(engine, { reset: true, "explain-tests": "on" });
    expect(engine.settings().explainTests).toBe(false);
  });

  it("watches a folder once, however it is typed", () => {
    const folder = mkdtempSync(join(tmpdir(), "himyc-settings-watch-"));
    settingsCommand(engine, { watch: `  ${folder}/ ` });
    settingsCommand(engine, { watch: join(folder, "sub", "..") });
    expect(engine.settings().exportFolders).toEqual([folder]);
    const other = join(folder, "other");
    mkdirSync(other);
    settingsCommand(engine, { watch: other });
    expect(engine.settings().exportFolders).toEqual([folder, other]);
  });

  it("reads ~ as the home folder, but not ~name", () => {
    settingsCommand(engine, { watch: "~" });
    expect(engine.settings().exportFolders).toEqual([homedir()]);
    const e = thrown(() => settingsCommand(engine, { watch: "~nobody-at-all" }));
    expect(e.message).toBe(`No folder at ${join(process.cwd(), "~nobody-at-all")}`);
  });

  it("refuses an empty folder, and a folder that doesn't exist", () => {
    for (const flag of ["watch", "unwatch"] as const) {
      const e = thrown(() => settingsCommand(engine, { [flag]: "   " }));
      expect(e.message).toBe(`--${flag} takes a folder`);
      expect(e.hint).toBe(`himyc settings --${flag} ~/Downloads`);
    }
    const missing = join(data, "nope");
    expect(thrown(() => settingsCommand(engine, { watch: missing })).message).toBe(
      `No folder at ${missing}`,
    );
    expect(engine.settings().exportFolders).toEqual([]);
  });

  it("stops watching a folder, and refuses one that isn't watched", () => {
    const a = mkdtempSync(join(tmpdir(), "himyc-settings-a-"));
    const b = mkdtempSync(join(tmpdir(), "himyc-settings-b-"));
    settingsCommand(engine, { watch: a });
    settingsCommand(engine, { watch: b });
    settingsCommand(engine, { unwatch: `${a}/` });
    expect(engine.settings().exportFolders).toEqual([b]);
    const e = thrown(() => settingsCommand(engine, { unwatch: a }));
    expect(e.message).toBe(`${a} is not watched`);
    expect(e.hint).toContain("himyc settings");
    // a folder that has gone away can still be unwatched
    const gone = join(b, "..", "himyc-never-made");
    expect(thrown(() => settingsCommand(engine, { unwatch: gone })).message).toContain(
      "is not watched",
    );
  });

  it("refuses Haiku before saving anything", () => {
    const e = thrown(() => settingsCommand(engine, { model: "sonnet", "sorting-model": "haiku" }));
    expect(e.message).toBe("haiku is not used by this app");
    expect(engine.settings().models).toEqual({});
  });

  it("has help for every flag the command reads", () => {
    for (const flag of [
      "--model",
      "--effort",
      "--sorting-model",
      "--sorting-effort",
      "--questions-model",
      "--questions-effort",
      "--explain-tests",
      "--watch",
      "--unwatch",
      "--reset",
    ])
      expect(SETTINGS_HELP).toContain(`  ${flag} `);
  });
});
