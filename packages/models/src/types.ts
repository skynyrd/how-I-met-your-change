import type { z } from "zod";

/** Product-level roles (Epic 06). The router maps each to a runner + model. */
export type Role = "analysis" | "writing" | "questions" | "light";

export interface RunnerInfo {
  id: string;
  label: string;
  mechanism: "api-key" | "local-cli" | "oauth" | "local-model" | "bridge";
  billing: "metered-api" | "user-subscription" | "free-local";
  egress: { leavesMachine: boolean; recipient: string; policySummary: string; policyUrl: string };
  structuredOutput: "native-strict" | "native-best-effort" | "prompt-and-validate";
  supportsTools: boolean;
  streaming: boolean;
  caveat?: string;
}

export interface RunnerStatus {
  available: boolean;
  authenticated: boolean | "unknown";
  detail: string;
  fix?: string;
  billingNote?: string;
}

export interface ModelInfo {
  id: string;
  label: string;
  tier?: "frontier" | "balanced" | "fast";
  contextTokens?: number;
  /** For an alias ("opus"): the model it resolved to when this version shipped. */
  latest?: string;
}

export interface Usage {
  /** Every input token the call processed, cached or not. */
  inputTokens?: number;
  outputTokens?: number;
  /** The part of inputTokens read back from the provider's prompt cache. */
  cachedInputTokens?: number;
  /** Model round trips: one per answer, plus one per round of tool calls. */
  turns?: number;
  costUsd?: number;
  costKind: "metered" | "subscription-estimate" | "free";
  durationMs: number;
}

/** A read-only tool the model may call (RepoTools are one ToolSet; Epic 06 / Q8). */
export interface ToolDef {
  name: string;
  description: string;
  /** Zod schema for the arguments (converted to JSON Schema for the provider). */
  input: z.ZodObject;
  /**
   * `session` lives as long as one model conversation (one Claude Code call):
   * tools use it to remember what that conversation has already been shown.
   */
  run(args: unknown, signal: AbortSignal, session: Map<string, unknown>): Promise<string>;
}

export interface ToolBudget {
  maxCalls: number;
  maxBytes: number;
}

export interface ToolCallRecord {
  tool: string;
  args: unknown;
  bytes: number;
  error?: string;
}

export interface Message {
  role: "user" | "assistant";
  content: string;
}

export interface GenerateBase {
  model: string;
  system: string;
  messages: Message[];
  maxOutputTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
  tools?: { defs: ToolDef[]; budget: ToolBudget };
  /** Reasoning effort, where the runner supports it (Claude Code `--effort`). */
  effort?: Effort;
  /** Called with tool calls and text deltas as they happen (progress UI). */
  onEvent?: (e: RunnerEvent) => void;
  meta?: { storyId?: string; stage?: string };
}

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";
export const EFFORTS: readonly Effort[] = ["low", "medium", "high", "xhigh", "max"];

/** What the model process is doing right now (progress UI and diagnostics). */
export type ActivityPhase =
  | "queued"
  | "launching"
  | "started"
  | "thinking"
  | "writing"
  | "using-tool"
  | "silent";

export type RunnerEvent =
  | { type: "text"; delta: string }
  | { type: "tool"; call: ToolCallRecord }
  /** `api`: Claude Code retrying the API (rate limit, overload); otherwise a repair round. */
  | { type: "retry"; attempt: number; reason: string; api?: boolean }
  | {
      type: "activity";
      phase: ActivityPhase;
      elapsedMs: number;
      /** Characters of answer (or thinking) received so far. */
      outputChars: number;
      detail?: string;
      /** The model that is answering, once the runner reports it ("claude-opus-5-5"). */
      model?: string;
    }
  /** The structured answer as streamed so far (incomplete JSON). */
  | { type: "partial"; json: string };

export interface GenerateObjectRequest<T> extends GenerateBase {
  schema: z.ZodType<T>;
  schemaName: string;
  /**
   * Semantic checks beyond the schema (e.g. "unit U9 does not exist").
   * Returned messages trigger the same single repair round (D6.2).
   */
  validate?: (value: T) => string[];
  /**
   * Advisory checks (a note that is too long, a hunk without a note). They
   * never start a repair round on their own; when `validate` problems need
   * one anyway, the advice is listed with them. The caller handles what is
   * left (a small follow-up call, or a deterministic fix).
   */
  advise?: (value: T) => string[];
}

export interface ObjectResult<T> {
  value: T;
  usage: Usage;
  toolTrace: ToolCallRecord[];
  repaired: boolean;
  /** The model that actually answered, when the runner reports it. */
  servedModel?: string;
}

export interface TextResult {
  text: string;
  usage: Usage;
  toolTrace: ToolCallRecord[];
  /** The model that actually answered, when the runner reports it. */
  servedModel?: string;
}

export interface ModelRunner {
  readonly info: RunnerInfo;
  status(): Promise<RunnerStatus>;
  listModels(): Promise<ModelInfo[]>;
  generateObject<T>(req: GenerateObjectRequest<T>): Promise<ObjectResult<T>>;
  generateText(req: GenerateBase): Promise<TextResult>;
}
