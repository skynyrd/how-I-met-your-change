import { generateValidated } from "./structured";
import { ToolExecutor } from "./tools";
import type {
  Effort,
  GenerateBase,
  GenerateObjectRequest,
  ModelInfo,
  ModelRunner,
  ObjectResult,
  RunnerInfo,
  RunnerStatus,
  TextResult,
} from "./types";

export interface FakeCall {
  model: string;
  /** The effort the call was made with (none: the model's default). */
  effort?: Effort;
  schemaName?: string;
  system: string;
  prompt: string;
}

/** What a scripted reply can do: return JSON/text, and optionally call tools first. */
export interface FakeReply {
  value?: unknown;
  text?: string;
  toolCalls?: { name: string; args: unknown }[];
  /** The model to report as having answered (like Claude Code's init event). */
  servedModel?: string;
}

export type FakeHandler = (call: FakeCall, attempt: number) => FakeReply | Promise<FakeReply>;

/** Deterministic runner for pipeline/UI tests (Epic 06 "Fake runner"). */
export class FakeRunner implements ModelRunner {
  readonly info: RunnerInfo = {
    id: "fake",
    label: "Fake runner (tests)",
    mechanism: "local-model",
    billing: "free-local",
    egress: {
      leavesMachine: false,
      recipient: "localhost",
      policySummary: "Test double",
      policyUrl: "",
    },
    structuredOutput: "prompt-and-validate",
    supportsTools: true,
    streaming: false,
  };
  readonly calls: FakeCall[] = [];
  private readonly attempts = new Map<string, number>();

  constructor(private readonly handler: FakeHandler) {}

  async status(): Promise<RunnerStatus> {
    return { available: true, authenticated: true, detail: "fake" };
  }
  async listModels(): Promise<ModelInfo[]> {
    return [{ id: "fake-model", label: "Fake" }];
  }

  generateObject<T>(req: GenerateObjectRequest<T>): Promise<ObjectResult<T>> {
    return generateValidated(req, async (messages) => {
      const reply = await this.reply(
        req,
        messages.map((m) => m.content).join("\n\n"),
        req.schemaName,
      );
      return {
        value: reply.value,
        text: reply.text,
        usage: reply.usage,
        toolTrace: reply.trace,
        ...(reply.servedModel ? { servedModel: reply.servedModel } : {}),
      };
    });
  }

  async generateText(req: GenerateBase): Promise<TextResult> {
    const r = await this.reply(req, req.messages.map((m) => m.content).join("\n\n"));
    for (const ch of r.text ?? "") req.onEvent?.({ type: "text", delta: ch });
    return {
      text: r.text ?? "",
      usage: r.usage,
      toolTrace: r.trace,
      ...(r.servedModel ? { servedModel: r.servedModel } : {}),
    };
  }

  private async reply(req: GenerateBase, prompt: string, schemaName?: string) {
    const key = schemaName ?? "text";
    const attempt = this.attempts.get(key) ?? 0;
    this.attempts.set(key, attempt + 1);
    const call: FakeCall = { model: req.model, system: req.system, prompt };
    if (req.effort) call.effort = req.effort;
    if (schemaName) call.schemaName = schemaName;
    this.calls.push(call);
    const r = await this.handler(call, attempt);
    if (r.servedModel)
      req.onEvent?.({
        type: "activity",
        phase: "started",
        elapsedMs: 0,
        outputChars: 0,
        model: r.servedModel,
      });
    const tools = req.tools
      ? new ToolExecutor(req.tools.defs, req.tools.budget, (c) =>
          req.onEvent?.({ type: "tool", call: c }),
        )
      : undefined;
    for (const tc of r.toolCalls ?? [])
      await tools?.call(tc.name, tc.args, new AbortController().signal);
    return {
      ...r,
      usage: {
        costKind: "free" as const,
        durationMs: 1,
        inputTokens: Math.ceil(prompt.length / 4),
        outputTokens: 10,
      },
      trace: tools?.trace ?? [],
    };
  }
}
