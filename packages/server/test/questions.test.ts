import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type FakeHandler, FakeRunner } from "@himyc/models";
import { type Answer, type AnswerEvent, ChangeStory, DiffBundle, EngineError } from "@himyc/schema";
import { Store } from "@himyc/store";
import { describe, expect, it, vi } from "vitest";
import { Engine, QuestionRunner } from "../src";

const fixture = JSON.parse(
  readFileSync(join(import.meta.dirname, "../../fixtures/data/retry-idempotency.json"), "utf8"),
) as { story: unknown; bundle: unknown };

const STORY = "0123456789abcdef";

/**
 * A saved story whose repository is a local folder that does not exist: the
 * question runner's read-only reader fails to open (never any network), and
 * answers come from the story alone.
 */
function setup(handler: FakeHandler = () => ({ text: "An answer." }), consent = true) {
  const store = new Store(mkdtempSync(join(tmpdir(), "himyc-q-")));
  const runner = new FakeRunner(handler);
  const engine = new Engine({ store, runner });
  const story = ChangeStory.parse(fixture.story);
  story.id = STORY;
  story.source = {
    kind: "local-commit",
    repoPath: join(store.root, "no-such-repo"),
    rev: "HEAD",
  };
  store.saveStory(story, DiffBundle.parse(fixture.bundle));
  if (consent) store.recordConsent(engine.repoKeyOf(story.source), runner.info.id);
  return { store, runner, engine, questions: new QuestionRunner(engine) };
}

async function finish(q: QuestionRunner, answerId: string): Promise<AnswerEvent[]> {
  await q.get(answerId)!.done;
  const events: AnswerEvent[] = [];
  q.subscribe(answerId, (e) => events.push(e));
  return events;
}

describe("QuestionRunner", () => {
  it("refuses an unknown story", () => {
    const { questions } = setup();
    expect(() => questions.ask("ffffffffffffffff", { question: "Why?" })).toThrow(
      expect.objectContaining({ code: "SOURCE_NOT_FOUND" }),
    );
  });

  it("sends nothing for a repository whose code was not accepted", () => {
    const { questions, runner } = setup(undefined, false);
    expect(() => questions.ask(STORY, { question: "Why?" })).toThrow(
      expect.objectContaining({
        code: "INPUT_INVALID",
        hint: expect.stringContaining("accept the preview"),
      }),
    );
    expect(runner.calls).toEqual([]);
  });

  it("streams an answer and keeps it, in the story's default thread", async () => {
    const { questions, store } = setup(() => ({ text: "  Because keys dedupe.  " }));
    const { answerId, threadId } = questions.ask(STORY, { question: "Why a key?" });
    expect(threadId).toBe("step:story");
    const events = await finish(questions, answerId);
    expect(events[0]).toEqual({ type: "activity", summary: "Reading the step and its code" });
    expect(
      events
        .filter((e) => e.type === "delta")
        .map((e) => (e as { text: string }).text)
        .join(""),
    ).toBe("  Because keys dedupe.  ");
    const done = events.at(-1) as Extract<AnswerEvent, { type: "done" }>;
    expect(done.type).toBe("done");
    expect(done.answer).toMatchObject({
      id: answerId,
      storyId: STORY,
      threadId: "step:story",
      question: "Why a key?",
      answer: "Because keys dedupe.",
      status: "done",
      filesRead: [],
    });
    expect(store.answers<Answer>(STORY)).toEqual([done.answer]);
  });

  it("gives earlier answers of the same thread to the model, and not other threads'", async () => {
    const { questions, runner } = setup(() => ({ text: `answer ${runner.calls.length}` }));
    const ask = async (question: string, stepId?: string) => {
      const { answerId } = questions.ask(STORY, { question, ...(stepId ? { stepId } : {}) });
      await questions.get(answerId)!.done;
    };
    await ask("FIRST-QUESTION about C1", "c-C1");
    await ask("OTHER-THREAD question", "c-C2");
    await ask("follow-up", "c-C1");
    const prompts = runner.calls.map((c) => c.prompt);
    expect(prompts[1]).not.toContain("FIRST-QUESTION");
    expect(prompts[2]).toContain("FIRST-QUESTION");
    expect(prompts[2]).not.toContain("OTHER-THREAD");
  });

  it("uses the model and effort the question asked for", async () => {
    const { questions, runner } = setup(() => ({ text: "ok", servedModel: "claude-sonnet-5-5" }));
    const { answerId } = questions.ask(STORY, {
      question: "Why?",
      model: { model: "sonnet", effort: "low" },
    });
    const events = await finish(questions, answerId);
    expect(runner.calls[0]).toMatchObject({ model: "sonnet", effort: "low" });
    expect(events).toContainEqual({ type: "activity", summary: "Asking Sonnet 5.5" });
    expect((events.at(-1) as { answer: Answer }).answer).toMatchObject({
      model: "sonnet",
      servedModel: "claude-sonnet-5-5",
      effort: "low",
    });
  });

  it("reports a failed call as an error event in API words, and saves nothing", async () => {
    const { questions, store } = setup(() => {
      throw new EngineError("PROVIDER_FAILED", "Claude Code exited", { hint: "Try again." });
    });
    const { answerId } = questions.ask(STORY, { question: "Why?" });
    const events = await finish(questions, answerId);
    expect(events.at(-1)).toEqual({
      type: "error",
      error: { code: "PROVIDER_FAILED", message: "Claude Code exited", hint: "Try again." },
    });
    expect(store.answers(STORY)).toEqual([]);
  });

  it("hides the internals of an unexpected failure", async () => {
    const { questions } = setup(() => {
      throw new TypeError("cannot read properties of undefined (secret internals)");
    });
    const { answerId } = questions.ask(STORY, { question: "Why?" });
    expect((await finish(questions, answerId)).at(-1)).toEqual({
      type: "error",
      error: { code: "INTERNAL", message: "Something went wrong inside the engine." },
    });
  });

  it("opens the repository once per story, and answers without it when it can't", async () => {
    const { questions, engine } = setup();
    const prepare = vi.spyOn(engine, "prepare");
    for (const q of ["one", "two"]) {
      const { answerId } = questions.ask(STORY, { question: q });
      const events = await finish(questions, answerId);
      expect(events.at(-1)!.type).toBe("done");
    }
    expect(prepare).toHaveBeenCalledTimes(1);
  });

  it("replays past events to a late subscriber, then follows live ones", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const { questions } = setup(async () => {
      await gate;
      return { text: "late" };
    });
    const { answerId } = questions.ask(STORY, { question: "Why?" });
    await new Promise((r) => setTimeout(r, 20));
    const seen: string[] = [];
    const stop = questions.subscribe(answerId, (e) => seen.push(e.type))!;
    expect(seen).toEqual(["activity"]);
    release();
    await questions.get(answerId)!.done;
    expect(seen.at(-1)).toBe("done");
    stop();
    expect(questions.subscribe("no-such-answer", () => {})).toBeNull();
  });
});
