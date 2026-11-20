import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  addUsage,
  FakeRunner,
  generateValidated,
  type Message,
  type RawAttempt,
  type RunnerEvent,
  type ToolDef,
  type Usage,
} from "../src";

const Answer = z.object({ answer: z.string(), n: z.number() });
const usage = (n: number): Usage => ({ costKind: "free", durationMs: n, inputTokens: n });

function scripted(replies: Partial<RawAttempt>[]) {
  const prompts: Message[][] = [];
  const attempt = async (messages: Message[]): Promise<RawAttempt> => {
    prompts.push(messages);
    const r = replies.shift();
    if (!r) throw new Error("no more replies");
    return { usage: usage(1), toolTrace: [], ...r };
  };
  return { prompts, attempt };
}

const req = (over: Record<string, unknown> = {}) => ({
  model: "m",
  system: "",
  messages: [{ role: "user" as const, content: "Explain." }],
  schema: Answer,
  schemaName: "Answer",
  ...over,
});

describe("generateValidated", () => {
  it("repairs text that is not JSON, quoting the text back to the model", async () => {
    const events: RunnerEvent[] = [];
    const { prompts, attempt } = scripted([
      { text: "I think the answer is 42." },
      { text: '{"answer":"x","n":42}' },
    ]);
    const r = await generateValidated(
      req({ onEvent: (e: RunnerEvent) => events.push(e) }),
      attempt,
    );
    expect(r).toMatchObject({ value: { answer: "x", n: 42 }, repaired: true });
    expect(prompts[1]![1]).toEqual({ role: "assistant", content: "I think the answer is 42." });
    expect(prompts[1]![2]!.content).toMatch(/Output was not valid JSON/);
    expect(events).toEqual([
      { type: "retry", attempt: 1, reason: expect.stringContaining("not valid JSON") },
    ]);
  });

  it("prefers native structured output over text", async () => {
    const { attempt } = scripted([{ value: { answer: "native", n: 1 }, text: "not json" }]);
    expect((await generateValidated(req(), attempt)).value.answer).toBe("native");
  });

  it("sums usage and tool traces over both rounds, keeping the last served model", async () => {
    const { attempt } = scripted([
      {
        value: { answer: 1 },
        usage: usage(10),
        toolTrace: [{ tool: "a", args: {}, bytes: 1 }],
        servedModel: "m-1",
      },
      {
        value: { answer: "ok", n: 2 },
        usage: usage(5),
        toolTrace: [{ tool: "b", args: {}, bytes: 2 }],
        servedModel: "m-2",
      },
    ]);
    const r = await generateValidated(req(), attempt);
    expect(r.usage).toEqual({ costKind: "free", durationMs: 15, inputTokens: 15 });
    expect(r.toolTrace.map((t) => t.tool)).toEqual(["a", "b"]);
    expect(r.servedModel).toBe("m-2");
  });

  it("gives up after one repair with at most three problems in the hint", async () => {
    const bad = { value: {} };
    const Wide = z.object({
      a: z.string(),
      b: z.string(),
      c: z.string(),
      d: z.string(),
      e: z.string(),
    });
    const { attempt } = scripted([bad, bad]);
    const err = await generateValidated(req({ schema: Wide, schemaName: "Wide" }), attempt).catch(
      (e: unknown) => e,
    );
    expect(err).toMatchObject({
      code: "MODEL_OUTPUT_INVALID",
      message: "The model's Wide output was invalid after one repair",
      details: { problems: expect.any(Array), output: "{}" },
    });
    const hint = (err as { hint: string }).hint.split("\n");
    expect(hint).toHaveLength(4);
    expect(hint[3]).toBe("(and 2 more)");
  });

  it("truncates a huge invalid answer in the repair prompt and in the error", async () => {
    const huge = "x".repeat(70_000);
    const { prompts, attempt } = scripted([{ text: huge }, { text: huge }]);
    const err = await generateValidated(req(), attempt).catch((e: unknown) => e);
    expect(prompts[1]![1]!.content).toHaveLength(60_001);
    expect(prompts[1]![1]!.content.endsWith("…")).toBe(true);
    expect((err as { details: { output: string } }).details.output.length).toBeLessThanOrEqual(
      4001,
    );
  });

  it("accepts a repaired answer that still has advice, but not one with hard problems", async () => {
    const validate = (v: { n: number }) => (v.n < 0 ? ["n must not be negative"] : []);
    const advise = () => ["prefer a longer answer"];
    const ok = scripted([{ value: { answer: "a", n: -1 } }, { value: { answer: "a", n: 1 } }]);
    const r = await generateValidated(req({ validate, advise }), ok.attempt);
    expect(r).toMatchObject({ repaired: true, value: { n: 1 } });
    expect(ok.prompts[1]![2]!.content).toContain("- prefer a longer answer");

    const still = scripted([{ value: { answer: "a", n: -1 } }, { value: { answer: "a", n: -2 } }]);
    await expect(generateValidated(req({ validate }), still.attempt)).rejects.toMatchObject({
      code: "MODEL_OUTPUT_INVALID",
      details: { problems: ["n must not be negative"] },
    });
  });
});

describe("addUsage", () => {
  it("adds what either side measured and leaves out what neither did", () => {
    expect(
      addUsage(
        { costKind: "metered", durationMs: 1, inputTokens: 3, costUsd: 0.5 },
        { costKind: "free", durationMs: 2, outputTokens: 4, turns: 1, cachedInputTokens: 7 },
      ),
    ).toEqual({
      costKind: "metered",
      durationMs: 3,
      inputTokens: 3,
      outputTokens: 4,
      cachedInputTokens: 7,
      costUsd: 0.5,
      turns: 1,
    });
  });
});

describe("FakeRunner", () => {
  it("reports itself as a local, logged-in test double", async () => {
    const f = new FakeRunner(() => ({ text: "" }));
    expect(await f.status()).toEqual({ available: true, authenticated: true, detail: "fake" });
    expect(await f.listModels()).toEqual([{ id: "fake-model", label: "Fake" }]);
    expect(f.info.egress.leavesMachine).toBe(false);
  });

  it("counts attempts per schema and runs scripted tool calls through the budget", async () => {
    const tool: ToolDef = {
      name: "read_file",
      description: "",
      input: z.object({ path: z.string() }),
      run: async () => "body",
    };
    const events: RunnerEvent[] = [];
    const attempts: [string | undefined, number][] = [];
    const f = new FakeRunner((call, attempt) => {
      attempts.push([call.schemaName, attempt]);
      return {
        text: "hi",
        toolCalls: [
          { name: "read_file", args: { path: "a" } },
          { name: "read_file", args: { path: "b" } },
        ],
      };
    });
    const r = await f.generateText({
      model: "m",
      system: "",
      messages: [],
      tools: { defs: [tool], budget: { maxCalls: 1, maxBytes: 100 } },
      onEvent: (e) => events.push(e),
    });
    await f.generateText({ model: "m", system: "", messages: [] });
    expect(r.text).toBe("hi");
    expect(r.toolTrace).toEqual([
      { tool: "read_file", args: { path: "a" }, bytes: 4 },
      { tool: "read_file", args: { path: "b" }, bytes: 0, error: "budget" },
    ]);
    expect(
      events.filter((e) => e.type === "text").map((e) => (e as { delta: string }).delta),
    ).toEqual(["h", "i"]);
    expect(attempts).toEqual([
      [undefined, 0],
      [undefined, 1],
    ]);
  });
});
