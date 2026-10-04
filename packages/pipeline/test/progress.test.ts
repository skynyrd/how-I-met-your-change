import { describe, expect, it } from "vitest";
import { countKey, lastString, type ProgressEvent, ProgressTracker } from "../src";

describe("partial answers", () => {
  it("reads the last complete string field, unescaped", () => {
    const json = '{"units":[{"unitId":"U1","summary":"Adds \\"retry\\""},{"unitId":"U2","summ';
    expect(lastString(json, "unitId")).toBe("U2");
    expect(lastString(json, "summary")).toBe('Adds "retry"');
    expect(countKey(json, "unitId")).toBe(2);
  });
});

describe("ProgressTracker", () => {
  const events: ProgressEvent[] = [];
  const t = new ProgressTracker((e) => events.push(e), {
    unitPath: (id) => ({ U1: "src/a.ts", U2: "src/b.ts" })[id],
    conceptTitle: () => undefined,
  });

  it("counts sorted units across calls and says which file it is on", () => {
    t.total("triage", 4);
    t.runner("triage", "triage", {
      type: "activity",
      phase: "thinking",
      elapsedMs: 3000,
      outputChars: 10,
    });
    expect(events.at(-1)).toMatchObject({ summary: "Claude is thinking · 3s", fraction: 0 });
    t.runner("triage", "triage", {
      type: "partial",
      json: '{"brief":{},"units":[{"unitId":"U1","summary":"Reads A from env"},{"unitId":"U2"',
    });
    t.finish("triage", "x", 0); // force a flush past the throttle
    const last = events.at(-1)!;
    expect(last.fraction).toBe(0.25); // U1 finished, U2 still being written
    expect(last.summary).toBe("src/b.ts");
    t.finish("triage", "triage", 2);
    expect(events.at(-1)!.fraction).toBe(0.5);
  });

  it("names the model once Claude Code reports it, and keeps it for the stage", () => {
    t.runner("present", "present:C1", {
      type: "activity",
      phase: "started",
      elapsedMs: 900,
      outputChars: 0,
      detail: "Claude Code started · Opus 5.5",
      model: "claude-opus-5-5",
    });
    t.runner("present", "present:C1", {
      type: "activity",
      phase: "writing",
      elapsedMs: 4000,
      outputChars: 10,
    });
    expect(events.at(-1)).toMatchObject({
      stage: "present",
      model: "claude-opus-5-5",
      summary: "Opus 5.5 is writing · 4s",
    });
    t.finish("present", "present:C1", 1);
    expect(events.at(-1)).toMatchObject({ stage: "present", model: "claude-opus-5-5" });
  });

  it("puts a silent call first", () => {
    t.runner("triage", "triage:2", {
      type: "activity",
      phase: "silent",
      elapsedMs: 50_000,
      outputChars: 0,
      detail: "Claude Code has not started answering after 45s",
    });
    expect(events.at(-1)).toMatchObject({
      activity: "silent",
      summary: "Claude Code has not started answering after 45s",
    });
  });
});
