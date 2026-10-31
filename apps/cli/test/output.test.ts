// In-process tests of the CLI's text rendering (apps/cli/src/output.ts).
// cli.test.ts drives the same code end to end through a subprocess; these pin
// the formatting contract piece by piece.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ChangeStory,
  DiffBundle,
  type EgressPreview,
  type LibraryItem,
  type StageRecord,
} from "@himyc/schema";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type Output = typeof import("../src/output");
type PipelineEvent = Parameters<InstanceType<Output["StageNarrator"]>["event"]>[0];

const root = fileURLToPath(new URL("../../../", import.meta.url));
const raw = JSON.parse(
  readFileSync(join(root, "packages/fixtures/data/retry-idempotency.json"), "utf8"),
);
const fixture = ChangeStory.parse(raw.story);
const bundle = DiffBundle.parse(raw.bundle);

const ESC = String.fromCharCode(27);

/** The colour helpers read NO_COLOR and isTTY when the module loads: import it fresh. */
async function loadOutput(env: { noColor: boolean; stderrTTY?: boolean; stdoutTTY?: boolean }) {
  if (env.noColor) vi.stubEnv("NO_COLOR", "1");
  else vi.stubEnv("NO_COLOR", undefined);
  const restore: (() => void)[] = [];
  for (const [stream, tty] of [
    [process.stderr, env.stderrTTY],
    [process.stdout, env.stdoutTTY],
  ] as const) {
    if (tty === undefined) continue;
    const before = Object.getOwnPropertyDescriptor(stream, "isTTY");
    Object.defineProperty(stream, "isTTY", { value: tty, configurable: true, writable: true });
    restore.push(() => {
      if (before) Object.defineProperty(stream, "isTTY", before);
      else delete (stream as { isTTY?: boolean }).isTTY;
    });
  }
  vi.resetModules();
  const mod: Output = await import("../src/output");
  return {
    mod,
    restore: () => {
      for (const r of restore) r();
    },
  };
}

/** A stand-in for process.stderr that keeps what is written. */
function fakeStream(tty: boolean, columns?: number) {
  const chunks: string[] = [];
  const out = {
    isTTY: tty,
    columns,
    write: (s: string) => {
      chunks.push(s);
      return true;
    },
  };
  return { out: out as unknown as NodeJS.WriteStream, chunks, text: () => chunks.join("") };
}

const stage = (over: Partial<StageRecord> & { name: string }): StageRecord => ({
  runner: "claude-code",
  model: "opus",
  durationMs: 1000,
  cached: false,
  ...over,
});

const story = (over: Partial<ChangeStory> = {}): ChangeStory =>
  ChangeStory.parse({ ...structuredClone(fixture), ...over });

let out: Output;
let restoreTTY: () => void = () => {};
beforeAll(async () => {
  const loaded = await loadOutput({ noColor: true });
  out = loaded.mod;
  restoreTTY = loaded.restore;
});
afterEach(() => {
  vi.useRealTimers();
});

describe("StageNarrator, stage and tool lines", () => {
  it("names each stage in words, and falls back to the stage id", () => {
    const s = fakeStream(false);
    const n = new out.StageNarrator(s.out);
    n.event({ type: "stage", stage: "triage", status: "start", detail: "12 changes" });
    n.event({ type: "stage", stage: "mystery" as never, status: "start" });
    expect(s.text()).toBe(
      "◦ Reading every change and sorting what matters · 12 changes\n◦ mystery\n",
    );
  });

  it("says which model answered a stage when it is done", () => {
    const s = fakeStream(false);
    const n = new out.StageNarrator(s.out);
    // no detail and no model yet: a finished stage prints nothing
    n.event({ type: "stage", stage: "structure", status: "done" });
    expect(s.text()).toBe("");
    n.event({
      type: "progress",
      stage: "structure",
      summary: "thinking",
      elapsedMs: 1000,
      outputChars: 0,
      model: "claude-opus-5-5",
    });
    n.event({ type: "stage", stage: "structure", status: "done" });
    n.event({ type: "stage", stage: "structure", status: "done", detail: "2 concepts" });
    // a model seen only for another stage is not attributed to this one
    n.event({ type: "stage", stage: "narrative", status: "done", detail: "written" });
    expect(s.chunks).toEqual(["  by Opus 5.5\n", "  2 concepts · Opus 5.5\n", "  written\n"]);
  });

  it("marks skipped and failed stages", () => {
    const s = fakeStream(false);
    const n = new out.StageNarrator(s.out);
    n.event({ type: "stage", stage: "investigate", status: "skipped" });
    n.event({
      type: "stage",
      stage: "investigate",
      status: "skipped",
      detail: "--no-investigation",
    });
    n.event({ type: "stage", stage: "synthesis", status: "failed" });
    expect(s.chunks).toEqual([
      "  Looking around the repository — skipped (not needed)\n",
      "  Looking around the repository — skipped (--no-investigation)\n",
      "! Putting it all together — failed\n",
    ]);
  });

  it("prints tool calls with what they read, the side, and an error", () => {
    const s = fakeStream(false);
    const n = new out.StageNarrator(s.out);
    n.event({
      type: "tool",
      stage: "investigate",
      call: { tool: "read_file", args: { path: "src/a.ts", side: "head" }, bytes: 10 },
    });
    n.event({
      type: "tool",
      stage: "investigate",
      call: { tool: "find_symbol", args: { name: "charge" }, bytes: 0, error: "not found" },
    });
    n.event({
      type: "tool",
      stage: "investigate",
      call: { tool: "grep", args: { pattern: "TODO" }, bytes: 0 },
    });
    n.event({ type: "tool", stage: "investigate", call: { tool: "list_dir", args: {}, bytes: 0 } });
    expect(s.chunks).toEqual([
      "    read file src/a.ts (head)\n",
      "    find symbol charge — not found\n",
      "    grep TODO\n",
      "    list dir \n",
    ]);
  });

  it("prints warnings, and ignores events it has nothing to say about", () => {
    const s = fakeStream(false);
    const n = new out.StageNarrator(s.out);
    n.event({ type: "warning", code: "X", message: "Some files were too big" });
    n.event({ type: "partial", story: fixture } as PipelineEvent);
    n.warn("direct");
    n.progress("Cloning", "acme/shop");
    n.progress("Reading");
    expect(s.chunks).toEqual([
      "! Some files were too big\n",
      "! direct\n",
      "  Cloning acme/shop…\n",
      "  Reading…\n",
    ]);
  });

  it("says how long the whole run took", () => {
    vi.useFakeTimers({ now: 0 });
    const s = fakeStream(false);
    const n = new out.StageNarrator(s.out);
    vi.setSystemTime(41_600);
    n.done();
    expect(s.text()).toBe("  finished in 42s\n\n");
  });
});

describe("StageNarrator, progress", () => {
  const progress = (over: Partial<Extract<PipelineEvent, { type: "progress" }>> = {}) =>
    ({
      type: "progress",
      stage: "triage",
      summary: "Reading src/a.ts",
      elapsedMs: 3_400,
      outputChars: 0,
      ...over,
    }) as PipelineEvent;

  it("without a terminal, speaks only when Claude goes quiet, once per message", () => {
    const s = fakeStream(false);
    const n = new out.StageNarrator(s.out);
    n.event(progress({ activity: "thinking" }));
    n.event(progress({ activity: "silent", summary: "No output for 60s" }));
    n.event(progress({ activity: "silent", summary: "No output for 60s" }));
    n.event(progress({ activity: "writing" }));
    n.event(progress({ activity: "silent", summary: "No output for 120s" }));
    expect(s.chunks).toEqual(["! No output for 60s\n", "! No output for 120s\n"]);
  });

  it("in a terminal, keeps one live line with a bar, the model and the time", () => {
    const s = fakeStream(true, 120);
    const n = new out.StageNarrator(s.out);
    n.event(progress({ fraction: 0.5, model: "claude-opus-5-5" }));
    expect(s.chunks).toEqual([`\r${ESC}[2K  ██████░░░░░░  50% Reading src/a.ts · Opus 5.5 · 3s`]);
    // the next permanent line clears the live one first
    n.line("next");
    expect(s.chunks.slice(1)).toEqual([`\r${ESC}[2K`, "next\n"]);
    // and only once
    n.line("again");
    expect(s.chunks.slice(3)).toEqual(["again\n"]);
  });

  it("leaves out the bar when the stage can't be counted, and a model the summary names", () => {
    const s = fakeStream(true, 120);
    const n = new out.StageNarrator(s.out);
    n.event(progress({ summary: "Opus 5.5 is thinking", model: "claude-opus-5-5" }));
    n.event(progress({ fraction: 1, elapsedMs: 0 }));
    expect(s.chunks).toEqual([
      `\r${ESC}[2K  Opus 5.5 is thinking · 3s`,
      `\r${ESC}[2K  ████████████ 100% Reading src/a.ts · 0s`,
    ]);
  });

  it("cuts the live line to the terminal's width, never below 20 columns", () => {
    const summary = "x".repeat(200);
    const narrow = fakeStream(true, 40);
    new out.StageNarrator(narrow.out).event(progress({ summary }));
    const line = narrow.text().slice(`\r${ESC}[2K`.length);
    expect(line).toHaveLength(38);
    expect(line.endsWith("…")).toBe(true);

    const tiny = fakeStream(true, 5);
    new out.StageNarrator(tiny.out).event(progress({ summary }));
    expect(tiny.text().slice(`\r${ESC}[2K`.length)).toHaveLength(20);

    const unknown = fakeStream(true); // columns unknown: 80
    new out.StageNarrator(unknown.out).event(progress({ summary }));
    expect(unknown.text().slice(`\r${ESC}[2K`.length)).toHaveLength(78);
  });

  it("remembers the model of a stage for its done line", () => {
    const s = fakeStream(true, 120);
    const n = new out.StageNarrator(s.out);
    n.event(progress({ model: "claude-sonnet-5-5" }));
    n.event({ type: "stage", stage: "triage", status: "done", detail: "3 meaningful" });
    expect(s.chunks.at(-1)).toBe("  3 meaningful · Sonnet 5.5\n");
  });
});

describe("renderSummary", () => {
  const lines = (text: string) => text.split("\n");

  it("numbers the problem, the solution and each concept in teaching order", () => {
    const text = out.renderSummary(fixture, "/data/s/1", bundle.inventory);
    const heads = lines(text).filter((l) => /^\d\d {2}/.test(l));
    expect(heads).toEqual([
      "01  The problem",
      "02  The solution",
      "03  One key per payment attempt",
      "04  Remembering keys in the database",
      "05  Charging at most once",
      "06  A timeout, then a harmless retry",
    ]);
    expect(lines(text)[0]).toBe(fixture.headline);
    expect(lines(text)[1]).toBe("acme/shop#482 · Make payment retries idempotent");
    expect(text).toContain("How it fits together");
    expect(text.endsWith("saved to /data/s/1\n")).toBe(true);
  });

  it("keeps inline markers out of the prose", () => {
    const text = out.renderSummary(fixture, "/d", bundle.inventory);
    expect(text).not.toMatch(/\{\{(ref|claim|concept):/);
    expect(text).toContain("  Affected: Customers whose checkout timed out");
    // removing "({{concept:C1}})" leaves no space before punctuation
    expect(text).not.toMatch(/ [.,;:]/);
  });

  it("lists each concept's files, changed or read for context, once", () => {
    const text = out.renderSummary(fixture, "/d", bundle.inventory);
    expect(text).toContain("  src/payments/keys.ts · src/payments/types.ts");
    expect(text).toContain("  db/migrations/0007_payment_idempotency_key.sql · src/db/client.ts");
    // C3 refers to the same file three times
    expect(lines(text)).toContain("  src/payments/service.ts");
    expect(text).toContain("  → Next: where that name is remembered");
    // the last concept has no bridge
    const last = text.slice(text.indexOf("06  A timeout"), text.indexOf("How it fits together"));
    expect(last).not.toContain("→");
  });

  it("wraps prose at 76 columns, indented", () => {
    const long = story({
      solution: {
        ...fixture.solution!,
        headline: Array.from({ length: 40 }, (_, i) => `word${i}`).join(" "),
      },
    });
    const text = out.renderSummary(long, "/d", bundle.inventory);
    const start = lines(text).indexOf("02  The solution") + 1;
    const wrapped = lines(text).slice(start, start + 4);
    for (const l of wrapped) {
      expect(l.startsWith("  word")).toBe(true);
      expect(l.length).toBeLessThanOrEqual(78);
    }
    expect(wrapped.join(" ").replace(/\s+/g, " ").trim()).toBe(long.solution!.headline);
  });

  // wrap() pushes the (empty) current line before a first word longer than the width
  it.fails("does not print a blank line before a first word longer than a line", () => {
    const path = `packages/${"very-long-folder-name/".repeat(5)}file.ts`;
    const long = story({ solution: { ...fixture.solution!, headline: `${path} now retries` } });
    const text = out.renderSummary(long, "/d", bundle.inventory);
    const start = lines(text).indexOf("02  The solution") + 1;
    expect(lines(text)[start]).toBe(`  ${path}`);
  });

  it("only shows who is affected, not the user flow under it", () => {
    const s = story({
      problem: {
        ...fixture.problem!,
        affected: "Shoppers paying by card.\n\n1. They pay\n2. The page times out",
      },
    });
    const text = out.renderSummary(s, "/d", bundle.inventory);
    expect(text).toContain("  Affected: Shoppers paying by card.\n");
    expect(text).not.toContain("They pay");
  });

  it("says when the motivation is inferred", () => {
    const s = story({ problem: { ...fixture.problem!, evidenceSummary: "undocumented" } });
    expect(out.renderSummary(s, "/d", bundle.inventory)).toContain(
      "(The change doesn't state its motivation; this is inferred from the code.)",
    );
    expect(out.renderSummary(fixture, "/d", bundle.inventory)).not.toContain("inferred");
  });

  it("counts the other changes' files and lines", () => {
    const text = out.renderSummary(fixture, "/d", bundle.inventory);
    expect(text).toContain("Other changes\n  5 files · 16 lines not part of the main story");
    expect(text).toContain("  • 1 dependency lockfile — Dependency lockfile (pnpm-lock.yaml)");
    expect(text).toContain("  • 1 generated file — Generated: header contains @generated");

    const one = story({ otherChanges: fixture.otherChanges.slice(0, 1) });
    expect(out.renderSummary(one, "/d", bundle.inventory)).toContain(
      "  1 file · 2 lines not part of the main story",
    );
    const none = story({ otherChanges: [] });
    const text0 = out.renderSummary(none, "/d", bundle.inventory);
    expect(text0).toContain("  0 files · 0 lines not part of the main story");
    expect(text0).toContain("  Everything in this change is part of the story.");
  });

  it("lists warnings under Notes, only when there are some", () => {
    expect(out.renderSummary(fixture, "/d", bundle.inventory)).not.toContain("Notes");
    const s = story({
      warnings: [
        { code: "A", message: "One step was shortened" },
        { code: "B", message: "A file was too big" },
      ] as ChangeStory["warnings"],
    });
    expect(out.renderSummary(s, "/d", bundle.inventory)).toContain(
      "Notes\n  ! One step was shortened\n  ! A file was too big\n",
    );
  });

  it("ends with the calls, cost, extra files, token use and who wrote it", () => {
    const s = story({
      id: "abcdef0123456789",
      contextFiles: [...fixture.contextFiles, { ...fixture.contextFiles[0]!, id: "X2" }],
      provenance: {
        ...fixture.provenance,
        stages: [
          stage({
            name: "triage:1",
            model: "sonnet",
            servedModel: "claude-sonnet-5-5",
            inputTokens: 10_000,
            outputTokens: 500,
            costUsd: 0.05,
          }),
          stage({
            name: "structure",
            servedModel: "claude-opus-5-5",
            effort: "xhigh",
            inputTokens: 30_000,
            cachedInputTokens: 20_000,
            outputTokens: 1_500,
            costUsd: 0.071,
          }),
          stage({ name: "narrative", servedModel: "claude-opus-5-5", cached: true }),
        ],
      },
    });
    const tail = out.renderSummary(s, "/d", bundle.inventory).split("\n").slice(-5);
    expect(tail).toEqual([
      "complete · 2 model calls · ~$0.12 of plan usage (estimate) · read 2 extra files",
      "Model use: 40.0k tokens in (50% read from cache) · 2.0k out · details: himyc usage abcdef01",
      "Written by Opus 5.5 at xhigh · sorted by Sonnet 5.5",
      "saved to /d",
      "",
    ]);
  });

  it("leaves out cost, token use and the byline when there are none", () => {
    const s = story({
      contextFiles: [],
      provenance: { ...fixture.provenance, stages: [stage({ name: "structure", cached: true })] },
    });
    const tail = out.renderSummary(s, "/d", bundle.inventory).split("\n").slice(-4);
    expect(tail).toEqual(["complete · 0 model calls", "Written by Opus", "saved to /d", ""]);
    const one = story({
      contextFiles: [],
      provenance: { ...fixture.provenance, stages: [stage({ name: "structure" })] },
    });
    expect(out.renderSummary(one, "/d", bundle.inventory)).toContain("complete · 1 model call\n");
  });

  it("skips the problem and solution sections a story doesn't have", () => {
    const { problem: _p, solution: _s, synthesis: _y, ...rest } = structuredClone(fixture);
    const s = ChangeStory.parse(rest);
    const text = out.renderSummary(s, "/d", bundle.inventory);
    expect(text).not.toContain("The problem");
    expect(text).not.toContain("The solution");
    expect(text).not.toContain("How it fits together");
    // concepts still start at 03
    expect(text).toContain("03  One key per payment attempt");
  });
});

describe("writtenBy", () => {
  it("is empty without stages", () => {
    expect(out.writtenBy([])).toBe("");
  });

  it("names the writer and the sorter apart, with versions and the highest effort", () => {
    expect(
      out.writtenBy([
        stage({ name: "triage:1", model: "sonnet", servedModel: "claude-sonnet-5-5" }),
        stage({ name: "triage:2", model: "sonnet", servedModel: "claude-sonnet-5-5" }),
        stage({ name: "classify", model: "sonnet", effort: "low" }),
        stage({ name: "structure", servedModel: "claude-opus-5-5", effort: "high" }),
        stage({ name: "present:C1", servedModel: "claude-opus-5-5", effort: "xhigh" }),
        stage({ name: "present:C1:notes", servedModel: "claude-opus-5-5", effort: "medium" }),
      ]),
    ).toBe("Written by Opus 5.5 at xhigh · sorted by Sonnet 5.5 and Sonnet at low");
  });

  it("names every model that wrote, and capitalises a lone sorter", () => {
    expect(
      out.writtenBy([
        stage({ name: "structure", model: "claude-opus-5-5" }),
        stage({ name: "narrative", model: "claude-fable-1" }),
      ]),
    ).toBe("Written by Opus 5.5 and Fable 1");
    expect(out.writtenBy([stage({ name: "triage:1", model: "claude-sonnet-5-5" })])).toBe(
      "Sorted by Sonnet 5.5",
    );
  });

  it("only sorts stages named triage or classify, not ones that start with them", () => {
    expect(out.writtenBy([stage({ name: "triaged-notes", model: "sonnet" })])).toBe(
      "Written by Sonnet",
    );
  });
});

describe("renderPreview", () => {
  const preview = (over: Partial<EgressPreview> = {}): EgressPreview => ({
    repo: "acme/shop",
    recipient: "Anthropic",
    runner: "claude-code",
    files: 3,
    diffKb: 12,
    alsoIncluded: [],
    investigation: { enabled: false, maxCalls: 0 },
    neverSent: 0,
    billing: "your Claude plan",
    policy: "Anthropic's commercial terms",
    ...over,
  });

  it("shows the minimum: repository, code, investigation, billing and policy", () => {
    expect(out.renderPreview(preview()).split("\n")).toEqual([
      "",
      "This story will send code to Anthropic through your Claude Code.",
      "  Repository     acme/shop",
      "  Code included  3 files · ~12 KB of diff, plus surrounding code",
      "  Also included  nothing else",
      "  Investigation  off (diff only)",
      "  Billing        your Claude plan",
      "  Data policy    Anthropic's commercial terms",
      "",
    ]);
  });

  it("adds the change, the models, the size, what is never sent and the tests set aside", () => {
    const text = out.renderPreview(
      preview({
        files: 1,
        change: { label: "shop@85b44e2", subject: "Make retries safe" },
        models: [
          { label: "Opus 5.5", effort: "xhigh", role: "analysis and writing" },
          { label: "Sonnet 5.5", role: "sorting" },
        ],
        changedLines: 1,
        alsoIncluded: ["commit message", "PR description"],
        investigation: { enabled: true, maxCalls: 25 },
        neverSent: 1,
        testsSetAside: 2,
      }),
    );
    expect(text).toContain("  Change         shop@85b44e2 · Make retries safe\n");
    expect(text).toContain(
      "  Sent to        Opus 5.5 at xhigh effort for the analysis and writing; Sonnet 5.5 for sorting the changes\n",
    );
    expect(text).toContain("  Code included  1 file · ~12 KB");
    expect(text).toContain(
      "  Size           1 changed line to read, mechanical changes set aside\n",
    );
    expect(text).toContain("  Also included  commit message, PR description\n");
    expect(text).toContain(
      "  Investigation  the model may read up to 25 more files (read-only); they're listed afterwards\n",
    );
    expect(text).toContain("  Never sent     1 generated/lock/vendored/binary file\n");
    expect(text).toContain(
      "  Tests          2 test files not sent or explained (himyc settings --explain-tests on)\n",
    );
    expect(out.renderPreview(preview({ change: { label: "shop@85b44e2" } }))).toContain(
      "  Change         shop@85b44e2\n",
    );
  });

  it("groups thousands, and warns about a change above the line limit", () => {
    const big = preview({ files: 1_234, changedLines: 12_345, lineLimit: 4_000 });
    const stops = out.renderPreview(big);
    expect(stops).toContain("  Code included  1,234 files");
    expect(stops).toContain("  Size           12,345 changed lines to read");
    expect(stops).toContain(
      "More than the 4,000 stories work best with: the run stops before any model reads it. Add --allow-large to tell it anyway.",
    );
    expect(out.renderPreview(big, { allowLarge: true })).toContain(
      "More than the 4,000 stories work best with; told anyway (--allow-large).",
    );
    // at the limit, or without one, there is nothing to warn about
    expect(out.renderPreview(preview({ changedLines: 4_000, lineLimit: 4_000 }))).not.toContain(
      "More than",
    );
    expect(out.renderPreview(preview({ changedLines: 99_999 }))).not.toContain("More than");
  });
});

describe("renderList", () => {
  const item = (over: Partial<LibraryItem> & { id: string }): LibraryItem => ({
    title: "A story",
    source: "x",
    generatedAt: "2026-10-04T16:07:33.000Z",
    status: "complete",
    ...over,
  });

  it("says how to tell a first story", () => {
    expect(out.renderList([])).toBe(
      "No stories yet. Tell one with: himyc <pull request, commit or range>\n",
    );
  });

  it("lines up the columns and leaves the title unpadded", () => {
    const text = out.renderList([
      item({
        id: "4569aae214f14d3f",
        title: "Retries use `idempotencyKey()`",
        repo: { name: "catalog-api", full: "/code/catalog-api", kind: "local" },
        sourceLabel: "commit 846ef92",
        models: [
          { model: "opus", label: "Opus 5.5", stages: 5 },
          { model: "claude-opus-5-5", label: "Opus 5.5", stages: 1 },
          { model: "sonnet", label: "Sonnet 5.5", stages: 1 },
        ],
      }),
      item({
        id: "0123",
        generatedAt: "2026-09-30T08:00:00Z",
        status: "failed",
        repo: { name: "acme/shop", full: "github.com/acme/shop", kind: "github" },
        sourceLabel: "PR #482",
      }),
    ]);
    expect(text.split("\n")).toEqual([
      "4569aae214f14d3f  2026-10-04 16:07  catalog-api  commit 846ef92  Opus 5.5 · Sonnet 5.5  complete  Retries use idempotencyKey()",
      "0123              2026-09-30 08:00  acme/shop    PR #482                                failed    A story",
      "",
    ]);
  });

  it("drops columns nobody has, without leaving double gaps", () => {
    const text = out.renderList([item({ id: "aaaa" }), item({ id: "bbbbbb", title: "B" })]);
    expect(text).toBe(
      "aaaa    2026-10-04 16:07  complete  A story\nbbbbbb  2026-10-04 16:07  complete  B\n",
    );
  });

  it("tells repositories of the same name apart by their parent folder", () => {
    const text = out.renderList([
      item({ id: "a1", repo: { name: "bovi", full: "/home/me/work/bovi", kind: "local" } }),
      item({ id: "a2", repo: { name: "bovi", full: "C:\\code\\forks\\bovi", kind: "local" } }),
      item({ id: "a3", repo: { name: "solo", full: "/home/me/solo", kind: "local" } }),
      item({ id: "a4", repo: { name: "bovi", full: "/home/me/work/bovi/", kind: "local" } }),
    ]);
    const repos = text
      .trimEnd()
      .split("\n")
      .map((l) => l.split(/ {2,}/)[2]);
    expect(repos).toEqual(["work/bovi", "forks/bovi", "solo", "work/bovi"]);
  });

  it("shortens a long repository name to 32 characters", () => {
    const name = "a-really-long-repository-name-that-goes-on";
    const text = out.renderList([
      item({ id: "a1", repo: { name, full: `/x/${name}`, kind: "local" } }),
    ]);
    const cell = text.split(/ {2,}/)[2]!;
    expect(cell).toHaveLength(32);
    expect(cell).toBe(`${name.slice(0, 31)}…`);
  });
});

describe("colours", () => {
  let restore: () => void = () => {};
  beforeEach(() => {
    restoreTTY();
  });
  afterEach(() => {
    restore();
    vi.unstubAllEnvs();
  });

  it("are used in a terminal without NO_COLOR", async () => {
    const loaded = await loadOutput({ noColor: false, stderrTTY: true, stdoutTTY: true });
    restore = loaded.restore;
    const s = fakeStream(false);
    new loaded.mod.StageNarrator(s.out).warn("careful");
    expect(s.text()).toBe(`${ESC}[38;5;202m!${ESC}[39m careful\n`);
    const text = loaded.mod.renderSummary(fixture, "/d", bundle.inventory);
    expect(text.startsWith(`${ESC}[1m${fixture.headline}${ESC}[22m\n${ESC}[2m`)).toBe(true);
  });

  it("are left out with NO_COLOR, even in a terminal", async () => {
    const loaded = await loadOutput({ noColor: true, stderrTTY: true, stdoutTTY: true });
    restore = loaded.restore;
    const s = fakeStream(false);
    new loaded.mod.StageNarrator(s.out).warn("careful");
    expect(s.text()).toBe("! careful\n");
    expect(loaded.mod.renderSummary(fixture, "/d", bundle.inventory)).not.toContain(ESC);
  });

  it("follow each stream: bold for stdout, dim and marks for stderr", async () => {
    const loaded = await loadOutput({ noColor: false, stderrTTY: false, stdoutTTY: true });
    restore = loaded.restore;
    const text = loaded.mod.renderSummary(fixture, "/d", bundle.inventory);
    expect(text).toContain(`${ESC}[1m01  The problem${ESC}[22m`);
    expect(text).not.toContain(`${ESC}[2m`);
  });
});
