// In-process tests of `himyc usage` (apps/cli/src/usage.ts).
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ChangeStory, DiffBundle, EngineError, type StageRecord } from "@himyc/schema";
import { Store } from "@himyc/store";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderUsage, tokens, usageCommand, usageLine } from "../src/usage";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const raw = JSON.parse(
  readFileSync(join(root, "packages/fixtures/data/retry-idempotency.json"), "utf8"),
);
const fixture = ChangeStory.parse(raw.story);
const bundle = DiffBundle.parse(raw.bundle);

const stage = (over: Partial<StageRecord> & { name: string }): StageRecord => ({
  runner: "claude-code",
  model: "opus",
  durationMs: 1000,
  cached: false,
  ...over,
});

const withStages = (stages: StageRecord[], over: Partial<ChangeStory> = {}): ChangeStory =>
  ChangeStory.parse({
    ...structuredClone(fixture),
    ...over,
    provenance: { ...fixture.provenance, generatedAt: "2026-10-04T16:07:00Z", stages },
  });

describe("tokens", () => {
  it("writes counts short", () => {
    expect(tokens(undefined)).toBe("-");
    expect(tokens(0)).toBe("0");
    expect(tokens(999)).toBe("999");
    expect(tokens(1000)).toBe("1.0k");
    expect(tokens(1234)).toBe("1.2k");
    expect(tokens(99_000)).toBe("99.0k");
    expect(tokens(100_000)).toBe("100k");
    expect(tokens(123_456)).toBe("123k");
    expect(tokens(1_500_000)).toBe("1500k");
  });
});

describe("usageLine", () => {
  it("is empty when Claude Code reported no counts", () => {
    expect(usageLine(withStages([]))).toBe("");
    expect(usageLine(withStages([stage({ name: "structure" })]))).toBe("");
  });

  it("adds up the calls that were paid for, leaving out cached and hand-written stages", () => {
    const story = withStages([
      stage({ name: "triage:1", inputTokens: 1_000, cachedInputTokens: 250, outputTokens: 100 }),
      stage({ name: "structure", inputTokens: 3_000, outputTokens: 900 }),
      stage({ name: "narrative", cached: true, inputTokens: 50_000, outputTokens: 5_000 }),
      stage({ name: "hand", runner: "human", inputTokens: 50_000 }),
    ]);
    expect(usageLine(story)).toBe("Model use: 4.0k tokens in (6% read from cache) · 1.0k out");
  });

  it("leaves out the cache share when nothing was read from the cache", () => {
    const story = withStages([stage({ name: "structure", inputTokens: 500, outputTokens: 20 })]);
    expect(usageLine(story)).toBe("Model use: 500 tokens in · 20 out");
  });

  it("counts only cached stages' tokens as nothing", () => {
    const story = withStages([stage({ name: "structure", cached: true, inputTokens: 500 })]);
    expect(usageLine(story)).toBe("");
  });
});

describe("renderUsage", () => {
  it("says a hand-written story made no model calls", () => {
    // the fixture's only stage is hand-written
    expect(renderUsage(fixture)).toBe(
      `${fixture.headline}\nThis story was written by hand: no model calls.\n`,
    );
  });

  it("prints one aligned row per call, numbers on the right, then the totals", () => {
    const story = withStages([
      stage({
        name: "triage:1",
        model: "sonnet",
        servedModel: "claude-sonnet-5-5",
        inputTokens: 12_345,
        cachedInputTokens: 2_000,
        outputTokens: 800,
        turns: 1,
        costUsd: 0.04,
      }),
      stage({
        name: "investigate",
        servedModel: "claude-opus-5-5",
        effort: "xhigh",
        inputTokens: 150_000,
        cachedInputTokens: 120_000,
        outputTokens: 4_000,
        turns: 12,
        repaired: true,
        costUsd: 0.5,
      }),
      stage({ name: "structure", effort: "high", cached: true, inputTokens: 9, turns: 3 }),
      stage({ name: "hand", runner: "human" }),
    ]);
    expect(renderUsage(story).split("\n")).toEqual([
      fixture.headline,
      "acme/shop#482 · told 2026-10-04",
      "",
      "call         model       effort  input  cached  output  turns",
      "triage:1     Sonnet 5.5          12.3k    2.0k     800      1",
      "investigate  Opus 5.5    xhigh    150k    120k    4.0k     12  needed a second full call",
      "structure    Opus        high                                  from the stage cache, free",
      "",
      "2 model calls (1 served from the stage cache)",
      "Model use: 162k tokens in (75% read from cache) · 4.8k out",
      "~$0.54 of plan usage (Claude Code's estimate)",
      "",
    ]);
  });

  it("marks counts Claude Code didn't report, and says when none were", () => {
    const story = withStages([stage({ name: "structure" })]);
    const lines = renderUsage(story).split("\n");
    expect(lines[4]).toBe("structure  Opus               -       -       -");
    expect(lines).toContain("1 model call");
    expect(lines).toContain("Claude Code reported no token counts for these calls.");
    expect(renderUsage(story)).not.toContain("plan usage");
  });

  it("says nothing about tokens when every call came from the cache", () => {
    const story = withStages([
      stage({ name: "structure", cached: true }),
      stage({ name: "narrative", cached: true }),
    ]);
    const text = renderUsage(story);
    expect(text).toContain("0 model calls (2 served from the stage cache)\n");
    expect(text).not.toContain("Model use");
    expect(text).not.toContain("reported no token counts");
  });
});

describe("usageCommand", () => {
  let store: Store;
  let stdout: string[];
  beforeEach(() => {
    store = new Store(mkdtempSync(join(tmpdir(), "himyc-usage-unit-")));
    stdout = [];
    vi.spyOn(process.stdout, "write").mockImplementation((s) => {
      stdout.push(String(s));
      return true;
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const thrown = (fn: () => unknown): EngineError => {
    try {
      fn();
    } catch (e) {
      if (e instanceof EngineError) return e;
      throw e;
    }
    throw new Error("expected an EngineError");
  };

  it("says there are no stories yet", () => {
    const e = thrown(() => usageCommand(store, undefined));
    expect(e.code).toBe("INPUT_INVALID");
    expect(e.message).toBe("No stories yet");
    expect(e.hint).toContain("himyc ls");
    expect(stdout).toEqual([]);
  });

  it("prints the latest story without a target, and the one an id starts", () => {
    const older = withStages([stage({ name: "structure", inputTokens: 10 })], {
      id: "aaaa000000000000",
      headline: "The older one",
    });
    const newer = withStages([stage({ name: "structure", inputTokens: 20 })], {
      id: "bbbb000000000000",
      headline: "The newer one",
    });
    store.saveStory(older, bundle);
    store.saveStory(newer, bundle);
    const latest = store.listStories()[0]!.id;
    expect(usageCommand(store, undefined)).toBe(0);
    expect(stdout.join("")).toBe(renderUsage(store.loadStory(latest)!.story));
    stdout.length = 0;
    expect(usageCommand(store, "AAAA")).toBe(0);
    expect(stdout.join("")).toBe(renderUsage(older));
  });

  it("names a target that isn't in the library", () => {
    store.saveStory(withStages([], { id: "aaaa000000000000" }), bundle);
    expect(thrown(() => usageCommand(store, "ffff")).message).toBe(
      "No story “ffff” in your library",
    );
    // not an id at all
    expect(thrown(() => usageCommand(store, "story.json")).message).toBe(
      "No story “story.json” in your library",
    );
  });

  it("asks for more of an id two stories start with", () => {
    store.saveStory(withStages([], { id: "abcd000000000001" }), bundle);
    store.saveStory(withStages([], { id: "abcd000000000002" }), bundle);
    const e = thrown(() => usageCommand(store, "abcd"));
    expect(e.message).toBe("“abcd” starts 2 stories");
  });
});
