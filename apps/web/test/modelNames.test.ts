import type { Answer } from "@himyc/schema";
import { describe, expect, it } from "vitest";
import { answerMeta, callModel, labelFor } from "../src/new/modelNames";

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

  it("names recent calls by the model that answered", () => {
    expect(callModel({ model: "haiku", servedModel: "claude-haiku-4-5-20251001" })).toBe(
      "Haiku 4.5",
    );
    expect(callModel({ model: "claude-opus-5-5", effort: "xhigh" })).toBe("Opus 5.5 at xhigh");
    expect(callModel({})).toBe("—");
  });
});
