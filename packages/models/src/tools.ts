import { toJsonSchema } from "@himyc/schema";
import { zodIssues } from "./structured";
import type { ToolBudget, ToolCallRecord, ToolDef } from "./types";

/**
 * Runs ToolDefs with budget enforcement and call recording (Epic 06 RepoTools).
 * Both runners use it: in-process for the API runner, behind MCP for Claude Code.
 */
export class ToolExecutor {
  readonly trace: ToolCallRecord[] = [];
  private bytes = 0;
  /** State the tools keep for this one conversation (see ToolDef.run). */
  private readonly session = new Map<string, unknown>();
  private readonly byName: Map<string, ToolDef>;

  constructor(
    readonly defs: ToolDef[],
    readonly budget: ToolBudget,
    private readonly onCall?: (c: ToolCallRecord) => void,
  ) {
    this.byName = new Map(defs.map((d) => [d.name, d]));
  }

  describe(): { name: string; description: string; inputSchema: Record<string, unknown> }[] {
    return this.defs.map((d) => ({
      name: d.name,
      description: d.description,
      inputSchema: toJsonSchema(d.input),
    }));
  }

  get exhausted(): boolean {
    return this.trace.length >= this.budget.maxCalls || this.bytes >= this.budget.maxBytes;
  }

  /** Never throws: errors become tool results the model can read. */
  async call(
    name: string,
    args: unknown,
    signal: AbortSignal,
  ): Promise<{ text: string; isError: boolean }> {
    const record = (r: ToolCallRecord) => {
      this.trace.push(r);
      this.onCall?.(r);
    };
    if (this.exhausted) {
      const text = "Tool budget exhausted. Answer now with what you have.";
      record({ tool: name, args, bytes: 0, error: "budget" });
      return { text, isError: true };
    }
    const def = this.byName.get(name);
    if (!def) {
      record({ tool: name, args, bytes: 0, error: "unknown tool" });
      return { text: `Unknown tool ${name}`, isError: true };
    }
    const parsed = def.input.safeParse(args ?? {});
    if (!parsed.success) {
      const text = `Invalid arguments: ${zodIssues(parsed.error).join("; ")}`;
      record({ tool: name, args, bytes: 0, error: text });
      return { text, isError: true };
    }
    try {
      let text = await def.run(parsed.data, signal, this.session);
      const left = this.budget.maxBytes - this.bytes;
      if (text.length > left)
        text = `${text.slice(0, Math.max(0, left))}\n… truncated (byte budget reached)`;
      this.bytes += text.length;
      record({ tool: name, args: parsed.data, bytes: text.length });
      return { text, isError: false };
    } catch (e) {
      const text = `Tool error: ${(e as Error).message}`;
      record({ tool: name, args: parsed.data, bytes: 0, error: text });
      return { text, isError: true };
    }
  }
}
