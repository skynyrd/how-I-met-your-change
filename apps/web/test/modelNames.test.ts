import type { Answer } from "@himyc/schema";
import { describe, expect, it } from "vitest";
import { answerMeta, byFamily, callModel, labelFor, optionLabel } from "../src/new/modelNames";

describe("model names in the reader", () => {
  const models = [
    { id: "opus", label: "Opus 5.5", note: "always the latest", resolvesTo: "claude-opus-5-5" },
    { id: "claude-haiku-4-5-20251001", label: "Haiku 4.5" },
  ];

  it("names an alias by the version it resolves to", () => {
    expect(labelFor("opus", models)).toBe("Opus 5.5");
    expect(labelFor("sonnet", models)).toBe("Sonnet"); // unknown to the engine: no version
    expect(labelFor("claude-sonnet-5-5", [])).toBe("Sonnet 5.5");
  });

  it("says who answered a question", () => {
    const a: Answer = {
      id: "a",
      storyId: "s",
      threadId: "t",
      question: "q",
      answer: "x",
      model: "sonnet",
      servedModel: "claude-sonnet-5-5",
      effort: "low",
      createdAt: "",
      durationMs: 12_300,
      filesRead: ["src/a.ts"],
      status: "done",
    };
    expect(answerMeta(a)).toBe("Sonnet 5.5 · low effort · 12s · read src/a.ts");
    const { servedModel: _, effort: __, filesRead: ___, ...old } = a;
    expect(answerMeta({ ...old, filesRead: [] })).toBe("Sonnet · 12s");
  });

  it("offers both groups in one order, and shows a pinned version's exact id", () => {
    const offered = [
      { id: "opus", label: "Opus 5.5", note: "always the latest" },
      { id: "sonnet", label: "Sonnet 5.5", note: "always the latest" },
      { id: "haiku", label: "Haiku 4.5", note: "always the latest" },
      { id: "fable", label: "Fable 5.1", note: "always the latest" },
      // the engine lists pinned versions newest family first
      { id: "claude-fable-5-1", label: "Fable 5.1" },
      { id: "claude-opus-5-5", label: "Opus 5.5" },
      { id: "claude-sonnet-5-5", label: "Sonnet 5.5" },
      { id: "claude-haiku-4-5-20251001", label: "Haiku 4.5" },
    ];
    const aliases = byFamily(offered.slice(0, 4));
    const pinned = byFamily(offered.slice(4));
    expect(aliases.map((m) => m.id)).toEqual(["opus", "sonnet", "haiku", "fable"]);
    expect(pinned.map((m) => optionLabel(m, true))).toEqual([
      "Opus 5.5 — claude-opus-5-5",
      "Sonnet 5.5 — claude-sonnet-5-5",
      "Haiku 4.5 — claude-haiku-4-5-20251001",
      "Fable 5.1 — claude-fable-5-1",
    ]);
    expect(optionLabel(aliases[0]!, false)).toBe("Opus 5.5 · always the latest");
    // an unknown model keeps its place after the known families, and its id once
    expect(byFamily([{ id: "x-model" }, { id: "claude-haiku-9" }]).map((m) => m.id)).toEqual([
      "claude-haiku-9",
      "x-model",
    ]);
    expect(optionLabel({ id: "x-model", label: "x-model" }, true)).toBe("x-model");
  });

  it("names recent calls by the model that answered", () => {
    expect(callModel({ model: "haiku", servedModel: "claude-haiku-4-5-20251001" })).toBe(
      "Haiku 4.5",
    );
    expect(callModel({ model: "claude-opus-5-5", effort: "xhigh" })).toBe("Opus 5.5 at xhigh");
    expect(callModel({})).toBe("—");
  });
});
