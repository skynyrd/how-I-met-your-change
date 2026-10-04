// Contextual questions (Epic 12): one streamed answer per question, persisted
// next to the story; replayable over SSE like generation jobs.
import { randomUUID } from "node:crypto";
import { answerQuestion, type RepoReader } from "@himyc/pipeline";
import {
  type Answer,
  type AnswerEvent,
  EngineError,
  modelLabel,
  type QuestionRequest,
} from "@himyc/schema";
import type { Engine } from "./engine";
import { toApiError } from "./jobs";

interface Pending {
  events: AnswerEvent[];
  listeners: Set<(e: AnswerEvent) => void>;
  done: Promise<void>;
}

export class QuestionRunner {
  private readonly pending = new Map<string, Pending>();
  private readonly readers = new Map<string, Promise<RepoReader | undefined>>();

  constructor(private readonly engine: Engine) {}

  ask(storyId: string, req: QuestionRequest): { answerId: string; threadId: string } {
    const saved = this.engine.store.loadStory(storyId);
    if (!saved) throw new EngineError("SOURCE_NOT_FOUND", "No such story");
    const { story, bundle } = saved;
    // questions send code too: the repository must have been accepted before
    if (
      !this.engine.store.hasConsent(this.engine.repoKeyOf(story.source), this.engine.runner.info.id)
    )
      throw new EngineError(
        "INPUT_INVALID",
        "Sending this repository's code was not accepted yet",
        {
          hint: "Tell this story again from himyc and accept the preview first.",
        },
      );
    const id = randomUUID();
    const threadId = req.threadId ?? `step:${req.stepId ?? "story"}`;
    const history = this.engine.store
      .answers<Answer>(storyId)
      .filter((a) => a.threadId === threadId && a.status === "done")
      .map((a) => ({ question: a.question, answer: a.answer }));
    const p: Pending = { events: [], listeners: new Set(), done: Promise.resolve() };
    const emit = (e: AnswerEvent) => {
      p.events.push(e);
      for (const fn of p.listeners) fn(e);
    };
    this.pending.set(id, p);
    const started = Date.now();
    const base = {
      id,
      storyId,
      threadId,
      question: req.question,
      createdAt: new Date().toISOString(),
      ...(req.stepId ? { stepId: req.stepId } : {}),
      ...(req.note ? { note: req.note } : {}),
    };
    const profile = this.engine.questionProfile(req.model);
    p.done = (async () => {
      try {
        emit({ type: "activity", summary: "Reading the step and its code" });
        const reader = await this.reader(storyId, story.source);
        const router = this.engine.router(profile);
        const res = await answerQuestion({
          router,
          story,
          bundle,
          question: req.question,
          history,
          ...(req.stepId ? { stepId: req.stepId } : {}),
          ...(req.note ? { note: req.note } : {}),
          ...(reader ? { reader } : {}),
          onDelta: (text) => emit({ type: "delta", text }),
          onTool: (c) =>
            emit({
              type: "tool",
              summary:
                `${c.tool.replace(/_/g, " ")} ${(c.args as { path?: string; pattern?: string }).path ?? (c.args as { pattern?: string }).pattern ?? ""}`.trim(),
            }),
          onEvent: (e) => {
            if (e.type !== "activity") return;
            const who = e.model ? modelLabel(e.model) : "Claude";
            if (e.phase === "started") emit({ type: "activity", summary: `Asking ${who}` });
            else if (e.phase === "thinking" || e.phase === "silent" || e.phase === "queued")
              emit({
                type: "activity",
                summary:
                  e.phase === "thinking"
                    ? `${who} is thinking`
                    : (e.detail ?? "Waiting for Claude Code"),
              });
          },
        });
        const answer: Answer = {
          ...base,
          answer: res.text,
          model: res.model,
          ...(res.servedModel ? { servedModel: res.servedModel } : {}),
          ...(res.effort ? { effort: res.effort } : {}),
          durationMs: Date.now() - started,
          filesRead: res.filesRead,
          status: "done",
        };
        this.engine.store.saveAnswer(storyId, answer);
        emit({ type: "done", answer });
      } catch (e) {
        emit({ type: "error", error: toApiError(e) });
      }
    })();
    return { answerId: id, threadId };
  }

  subscribe(answerId: string, fn: (e: AnswerEvent) => void): (() => void) | null {
    const p = this.pending.get(answerId);
    if (!p) return null;
    for (const e of p.events) fn(e);
    p.listeners.add(fn);
    return () => p.listeners.delete(fn);
  }

  get(answerId: string): Pending | undefined {
    return this.pending.get(answerId);
  }

  /** Re-open the repository read-only so answers can look beyond the diff. */
  private reader(storyId: string, source: Parameters<Engine["prepare"]>[0]) {
    let r = this.readers.get(storyId);
    if (!r) {
      r = this.engine
        .prepare(source)
        .then((p) => p.raw.files as RepoReader)
        .catch(() => undefined);
      this.readers.set(storyId, r);
    }
    return r;
  }
}
