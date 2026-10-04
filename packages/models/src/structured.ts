import { EngineError } from "@himyc/schema";
import type { z } from "zod";
import { extractJson } from "./json";
import type { GenerateObjectRequest, Message, ObjectResult, ToolCallRecord, Usage } from "./types";

/** One raw model attempt, as returned by a runner's transport. */
export interface RawAttempt {
  /** Native structured output, if the transport produced one. */
  value?: unknown;
  /** Text output (used when no native value is present). */
  text?: string;
  usage: Usage;
  toolTrace: ToolCallRecord[];
}

export function addUsage(a: Usage, b: Usage): Usage {
  const sum = (x?: number, y?: number) =>
    x === undefined && y === undefined ? undefined : (x ?? 0) + (y ?? 0);
  const out: Usage = { costKind: a.costKind, durationMs: a.durationMs + b.durationMs };
  const input = sum(a.inputTokens, b.inputTokens);
  const output = sum(a.outputTokens, b.outputTokens);
  const cached = sum(a.cachedInputTokens, b.cachedInputTokens);
  const cost = sum(a.costUsd, b.costUsd);
  if (input !== undefined) out.inputTokens = input;
  if (output !== undefined) out.outputTokens = output;
  if (cached !== undefined) out.cachedInputTokens = cached;
  if (cost !== undefined) out.costUsd = cost;
  return out;
}

export function zodIssues(error: z.ZodError, limit = 25): string[] {
  return error.issues
    .slice(0, limit)
    .map((i) => `${i.path.length ? i.path.join(".") : "(root)"}: ${i.message}`);
}

/**
 * The shared validate/repair loop (D6.2): native or extracted JSON → Zod →
 * semantic checks → at most one targeted repair round → MODEL_OUTPUT_INVALID.
 */
export async function generateValidated<T>(
  req: GenerateObjectRequest<T>,
  attempt: (messages: Message[]) => Promise<RawAttempt>,
): Promise<ObjectResult<T>> {
  let messages = req.messages;
  let usage: Usage | undefined;
  const trace: ToolCallRecord[] = [];

  for (let round = 0; round < 2; round++) {
    const raw = await attempt(messages);
    usage = usage ? addUsage(usage, raw.usage) : raw.usage;
    trace.push(...raw.toolTrace);

    let candidate: unknown;
    let problems: string[];
    try {
      candidate = raw.value !== undefined ? raw.value : extractJson(raw.text ?? "");
      const parsed = req.schema.safeParse(candidate);
      if (parsed.success) {
        problems = req.validate?.(parsed.data) ?? [];
        if (problems.length === 0)
          return { value: parsed.data, usage, toolTrace: trace, repaired: round > 0 };
      } else {
        problems = zodIssues(parsed.error);
      }
    } catch (e) {
      candidate = raw.text;
      problems = [`Output was not valid JSON: ${(e as Error).message}`];
    }

    if (round === 1) {
      throw new EngineError(
        "MODEL_OUTPUT_INVALID",
        `The model's ${req.schemaName} output was invalid after one repair`,
        {
          hint: `${problems
            .slice(0, 3)
            .map((p) => p.slice(0, 160))
            .join("\n")}${problems.length > 3 ? `\n(and ${problems.length - 3} more)` : ""}`,
          details: { problems, output: truncate(JSON.stringify(candidate)) },
        },
      );
    }
    req.onEvent?.({ type: "retry", attempt: 1, reason: problems[0] ?? "invalid output" });
    messages = [
      ...req.messages,
      {
        role: "assistant",
        content: truncate(
          typeof candidate === "string" ? candidate : JSON.stringify(candidate),
          60_000,
        ),
      },
      {
        role: "user",
        content: [
          `Your ${req.schemaName} output has these problems:`,
          ...problems.map((p) => `- ${p}`),
          "",
          "Return the complete corrected JSON object. Fix only what is listed; keep everything else.",
        ].join("\n"),
      },
    ];
  }
  throw new Error("unreachable");
}

function truncate(s: string | undefined, n = 4000): string {
  if (!s) return "";
  return s.length > n ? `${s.slice(0, n)}…` : s;
}
