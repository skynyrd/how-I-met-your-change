import { EngineError } from "@himyc/schema";
import type {
  Effort,
  GenerateBase,
  GenerateObjectRequest,
  ModelRunner,
  ObjectResult,
  Role,
  TextResult,
} from "./types";

export interface Profile {
  runner: string;
  /** Model per role; missing roles fall back to `default`. */
  roles: Partial<Record<Role, string>>;
  default: string;
  /** Reasoning effort per role; missing roles use the runner's default. */
  effort?: Partial<Record<Role, Effort>>;
}

export const DEFAULT_PROFILES: Record<string, Profile> = {
  "claude-plan": {
    runner: "claude-code-cli",
    default: "opus",
    roles: { analysis: "opus", writing: "opus", questions: "sonnet", light: "haiku" },
  },
  "claude-api": {
    runner: "anthropic-api",
    default: "claude-opus-5-5",
    roles: {
      analysis: "claude-opus-5-5",
      writing: "claude-opus-5-5",
      questions: "claude-sonnet-5-5",
      light: "claude-haiku-4-5-20251001",
    },
  },
};

const DEFAULT_CONCURRENCY: Record<string, number> = { "claude-code-cli": 2, "anthropic-api": 4 };

class Semaphore {
  private queue: (() => void)[] = [];
  private active = 0;
  constructor(private readonly limit: number) {}
  get busy(): boolean {
    return this.active >= this.limit;
  }
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) await new Promise<void>((r) => this.queue.push(r));
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      this.queue.shift()?.();
    }
  }
}

export interface Routed {
  runner: ModelRunner;
  model: string;
  effort?: Effort;
  generateObject<T>(req: Omit<GenerateObjectRequest<T>, "model">): Promise<ObjectResult<T>>;
  generateText(req: Omit<GenerateBase, "model">): Promise<TextResult>;
}

/** Maps product roles to (runner, model) — product code never names a vendor (D6.1). */
export class ModelRouter {
  private readonly limits = new Map<string, Semaphore>();

  constructor(
    private readonly runners: Map<string, ModelRunner>,
    readonly profile: Profile,
    concurrency: Record<string, number> = {},
    /** Called after each call whose runner reported the model that answered. */
    private readonly hooks: { onServed?: (requested: string, served: string) => void } = {},
  ) {
    for (const id of runners.keys())
      this.limits.set(id, new Semaphore(concurrency[id] ?? DEFAULT_CONCURRENCY[id] ?? 2));
  }

  for(role: Role): Routed {
    const runner = this.runners.get(this.profile.runner);
    if (!runner)
      throw new EngineError(
        "PROVIDER_NOT_CONFIGURED",
        `Model runner "${this.profile.runner}" is not available`,
        {
          hint: "Choose a model runner in Settings.",
        },
      );
    const model = this.profile.roles[role] ?? this.profile.default;
    const effort = this.profile.effort?.[role];
    const sem = this.limits.get(runner.info.id)!;
    const queued = (req: Pick<GenerateBase, "onEvent">) => {
      if (sem.busy)
        req.onEvent?.({
          type: "activity",
          phase: "queued",
          elapsedMs: 0,
          outputChars: 0,
          detail: "Waiting for another Claude Code call to finish",
        });
    };
    const extra = effort ? { model, effort } : { model };
    const served = <R extends { servedModel?: string }>(r: R): R => {
      if (r.servedModel) {
        try {
          this.hooks.onServed?.(model, r.servedModel);
        } catch {
          // bookkeeping only; never fails the call
        }
      }
      return r;
    };
    return {
      runner,
      model,
      ...(effort ? { effort } : {}),
      generateObject: (req) => {
        queued(req);
        return sem.run(() => runner.generateObject({ ...req, ...extra })).then(served);
      },
      generateText: (req) => {
        queued(req);
        return sem.run(() => runner.generateText({ ...req, ...extra })).then(served);
      },
    };
  }
}
