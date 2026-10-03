import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EngineError, toJsonSchema } from "@himyc/schema";
import { McpToolServer } from "../mcp-http";
import { generateValidated, type RawAttempt } from "../structured";
import { ToolExecutor } from "../tools";
import type {
  GenerateBase,
  GenerateObjectRequest,
  Message,
  ModelInfo,
  ModelRunner,
  ObjectResult,
  RunnerInfo,
  RunnerStatus,
  TextResult,
  Usage,
} from "../types";

export const CLAUDE_CODE_RUNNER_INFO: RunnerInfo = {
  id: "claude-code-cli",
  label: "Claude Code (your Claude plan)",
  mechanism: "local-cli",
  billing: "user-subscription",
  egress: {
    leavesMachine: true,
    recipient: "Anthropic",
    policySummary:
      "Uses your own Claude Code login. Whether conversations may be used for training follows your Claude privacy settings.",
    policyUrl: "https://code.claude.com/docs/en/legal-and-compliance",
  },
  structuredOutput: "native-strict",
  supportsTools: true,
  streaming: true,
  caveat:
    "Runs your installed Claude Code with your own login and counts against your plan's usage limits. Intended for personal use. Anthropic's policy on scripted use changed several times in 2026.",
};

/** Built-in tools that are harmless in our locked-down call (structured output plumbing). */
const DEFAULT_ALLOWED_INTERNAL_TOOLS = ["StructuredOutput", "EndConversation"];
const MCP_SERVER = "himyc";
const FALLBACK = "__fallback__";

/** Environment passed to the CLI: an allowlist (Epic 13), never our own secrets. */
const ENV_ALLOW =
  /^(PATH|PATHEXT|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMDATA|SYSTEMROOT|COMSPEC|TEMP|TMP|TMPDIR|LANG|LC_\w+|TERM|XDG_\w+|SHELL|USER|LOGNAME|HTTPS?_PROXY|https?_proxy|NO_PROXY|no_proxy|NODE_EXTRA_CA_CERTS|SSL_CERT_FILE|SSL_CERT_DIR|CLAUDE_CONFIG_DIR|HIMYC_FAKE_\w+)$/;

export interface ClaudeCodeRunnerOptions {
  /** Command to run, e.g. ["claude"] (default) or ["node", "fake-claude.mjs"] in tests. */
  command?: string[];
  /** Also pass ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN through (then Console billing applies). */
  allowApiKeyEnv?: boolean;
  allowedInternalTools?: string[];
  /** Extra env (tests). */
  env?: NodeJS.ProcessEnv;
  defaultTimeoutMs?: number;
}

interface StreamResult {
  subtype?: string;
  is_error?: boolean;
  result?: string;
  structured_output?: unknown;
  total_cost_usd?: number;
  duration_ms?: number;
  num_turns?: number;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
  };
}

/**
 * Drives the user's own installed Claude Code in a locked-down, isolated way
 * (Epic 06 D6.4/D6.5): empty temp cwd, replaced system prompt, no built-in
 * tools, only our MCP tools when investigation is on, no session persistence,
 * and an init-event check that kills the run if isolation failed.
 */
class IsolationFallback extends Error {}

export class ClaudeCodeRunner implements ModelRunner {
  readonly info = CLAUDE_CODE_RUNNER_INFO;
  private readonly command: string[];
  /**
   * How user/project customizations are switched off. `--safe-mode` is
   * preferred; if it also drops our explicit `--mcp-config` server, fall back
   * to `--restricted` (ignores settings files, keeps explicit MCP config).
   */
  private isolation: "safe-mode" | "restricted" = "safe-mode";

  constructor(private readonly opts: ClaudeCodeRunnerOptions = {}) {
    this.command = opts.command ?? [process.env.HIMYC_CLAUDE_BIN ?? "claude"];
  }

  async status(): Promise<RunnerStatus> {
    const version = await this.exec(["--version"]).catch(() => null);
    if (version?.code !== 0)
      return {
        available: false,
        authenticated: false,
        detail: "Claude Code is not installed (or `claude` is not on PATH).",
        fix: "Install Claude Code: https://code.claude.com/docs/en/setup",
      };
    const auth = await this.exec(["auth", "status", "--json"]).catch(() => null);
    let method = "unknown";
    try {
      method = JSON.parse(auth?.stdout ?? "{}").authMethod ?? "unknown";
    } catch {}
    const v = version.stdout.trim();
    if (method === "none")
      return {
        available: true,
        authenticated: false,
        detail: `${v} — not logged in`,
        fix: "Run `claude auth login` and sign in with your Claude account.",
      };
    const billingNote =
      method === "claude.ai" || method === "oauth_token"
        ? "Uses your Claude plan's usage limits."
        : method === "api_key" || method === "api_key_helper"
          ? "Claude Code is using an API key: usage is billed to that Console account."
          : method === "third_party"
            ? "Claude Code is using a cloud provider (Bedrock/Vertex/Foundry)."
            : undefined;
    return {
      available: true,
      authenticated: method === "unknown" ? "unknown" : true,
      detail: `${v} — logged in via ${method}`,
      ...(billingNote ? { billingNote } : {}),
    };
  }

  async listModels(): Promise<ModelInfo[]> {
    return [
      { id: "opus", label: "Claude Opus (latest)", tier: "frontier" },
      { id: "sonnet", label: "Claude Sonnet (latest)", tier: "balanced" },
      { id: "haiku", label: "Claude Haiku (latest)", tier: "fast" },
      { id: "fable", label: "Claude Fable (latest)", tier: "frontier" },
    ];
  }

  generateObject<T>(req: GenerateObjectRequest<T>): Promise<ObjectResult<T>> {
    const schema = toJsonSchema(req.schema);
    return generateValidated(req, (messages) => this.invoke(req, messages, schema));
  }

  async generateText(req: GenerateBase): Promise<TextResult> {
    const raw = await this.invoke(req, req.messages, undefined);
    return { text: raw.text ?? "", usage: raw.usage, toolTrace: raw.toolTrace };
  }

  // ── one CLI invocation ─────────────────────────────────────────

  private async invoke(
    req: GenerateBase,
    messages: Message[],
    schema: Record<string, unknown> | undefined,
  ): Promise<RawAttempt> {
    try {
      return await this.invokeOnce(req, messages, schema);
    } catch (e) {
      if (!(e instanceof IsolationFallback) || this.isolation === "restricted") throw e;
      this.isolation = "restricted";
      return this.invokeOnce(req, messages, schema);
    }
  }

  private async invokeOnce(
    req: GenerateBase,
    messages: Message[],
    schema: Record<string, unknown> | undefined,
  ): Promise<RawAttempt> {
    const dir = mkdtempSync(join(tmpdir(), "himyc-claude-"));
    const tools = req.tools
      ? new ToolExecutor(req.tools.defs, req.tools.budget, (call) =>
          req.onEvent?.({ type: "tool", call }),
        )
      : undefined;
    const mcp = tools ? new McpToolServer(tools, MCP_SERVER) : undefined;
    try {
      const systemFile = join(dir, "system.md");
      writeFileSync(systemFile, req.system);
      const args = [
        "-p",
        "--output-format",
        "stream-json",
        "--verbose",
        "--model",
        req.model,
        "--system-prompt-file",
        systemFile,
        "--tools",
        "",
        this.isolation === "safe-mode" ? "--safe-mode" : "--restricted",
        "--strict-mcp-config",
        "--disable-slash-commands",
        "--no-session-persistence",
        "--max-turns",
        String(tools ? req.tools!.budget.maxCalls + 4 : 4),
      ];
      if (req.onEvent) args.push("--include-partial-messages");
      if (schema) args.push("--json-schema", JSON.stringify(schema));
      if (mcp) {
        await mcp.start();
        const cfg = join(dir, "mcp.json");
        writeFileSync(cfg, mcp.mcpConfig());
        args.push("--mcp-config", cfg, "--allowedTools", `mcp__${MCP_SERVER}`);
      } else {
        args.push("--disallowedTools", "mcp__*");
      }
      const result = await this.stream(args, renderPrompt(messages), dir, req, !!mcp);
      const usage: Usage = {
        costKind: "subscription-estimate",
        durationMs: result.duration_ms ?? 0,
      };
      if (result.usage?.input_tokens !== undefined)
        usage.inputTokens =
          result.usage.input_tokens +
          (result.usage.cache_read_input_tokens ?? 0) +
          (result.usage.cache_creation_input_tokens ?? 0);
      if (result.usage?.output_tokens !== undefined)
        usage.outputTokens = result.usage.output_tokens;
      if (result.usage?.cache_read_input_tokens !== undefined)
        usage.cachedInputTokens = result.usage.cache_read_input_tokens;
      if (result.total_cost_usd !== undefined) usage.costUsd = result.total_cost_usd;
      const attempt: RawAttempt = { usage, toolTrace: tools?.trace ?? [] };
      if (result.structured_output !== undefined && result.structured_output !== null)
        attempt.value = result.structured_output;
      if (result.result !== undefined) attempt.text = result.result;
      return attempt;
    } finally {
      await mcp?.stop();
      removeQuietly(dir);
    }
  }

  private stream(
    args: string[],
    prompt: string,
    cwd: string,
    req: GenerateBase,
    expectTools: boolean,
  ): Promise<StreamResult> {
    const [cmd, ...prefix] = this.command;
    return new Promise((resolve, reject) => {
      const child = spawn(cmd!, [...prefix, ...args], {
        cwd,
        env: this.env(),
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
      let settled = false;
      let buffer = "";
      let stderr = "";
      let result: StreamResult | undefined;
      const finish = (err: Error | null, value?: StreamResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        req.signal?.removeEventListener("abort", onAbort);
        if (err) {
          // Wait for the process to exit before rejecting: on Windows its cwd
          // (our temp dir) can't be removed while it is still running.
          if (child.exitCode !== null || child.signalCode !== null) return reject(err);
          const done = setTimeout(() => reject(err), 5000);
          child.once("close", () => {
            clearTimeout(done);
            reject(err);
          });
          stop();
        } else resolve(value!);
      };
      const stop = () => {
        if (child.exitCode !== null) return;
        child.kill("SIGINT");
        setTimeout(() => child.exitCode === null && child.kill("SIGTERM"), 3000).unref();
      };
      const onAbort = () => finish(new EngineError("CANCELLED", "Cancelled"));
      req.signal?.addEventListener("abort", onAbort, { once: true });
      const timer = setTimeout(
        () =>
          finish(
            new EngineError("PROVIDER_FAILED", "Claude Code took too long to answer", {
              hint: "Try again, or use a smaller change.",
            }),
          ),
        req.timeoutMs ?? this.opts.defaultTimeoutMs ?? 600_000,
      );

      const handle = (line: string) => {
        let ev: Record<string, unknown>;
        try {
          ev = JSON.parse(line);
        } catch {
          return;
        }
        if (ev.type === "system" && ev.subtype === "init") {
          const problem = this.checkIsolation(ev, expectTools);
          if (problem === FALLBACK) finish(new IsolationFallback("our MCP server was not loaded"));
          else if (problem)
            finish(
              new EngineError("PROVIDER_FAILED", `Refusing to run: ${problem}`, {
                hint: "Update How I Met Your Change or Claude Code; the isolation check failed.",
              }),
            );
        } else if (ev.type === "system" && ev.subtype === "api_retry") {
          req.onEvent?.({
            type: "retry",
            attempt: Number(ev.attempt ?? 1),
            reason: String(ev.error ?? "retry"),
          });
        } else if (ev.type === "stream_event") {
          const delta = (ev.event as { delta?: { type?: string; text?: string } } | undefined)
            ?.delta;
          if (delta?.type === "text_delta" && delta.text)
            req.onEvent?.({ type: "text", delta: delta.text });
        } else if (ev.type === "result") {
          result = ev as StreamResult;
        }
      };

      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        buffer += chunk;
        let nl = buffer.indexOf("\n");
        while (nl >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (line) handle(line);
          nl = buffer.indexOf("\n");
        }
      });
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (d: string) => {
        stderr = (stderr + d).slice(-8000);
      });
      child.on("error", (e: NodeJS.ErrnoException) =>
        finish(
          e.code === "ENOENT"
            ? new EngineError(
                "PROVIDER_NOT_INSTALLED",
                "Claude Code is not installed (or `claude` is not on PATH)",
                {
                  hint: "Install Claude Code: https://code.claude.com/docs/en/setup",
                },
              )
            : e,
        ),
      );
      child.on("close", (code) => {
        if (buffer.trim()) handle(buffer.trim());
        if (settled) return;
        if (result && !result.is_error) return finish(null, result);
        finish(mapFailure(result, code, stderr));
      });
      child.stdin.on("error", () => {}); // EPIPE if the CLI exits early
      child.stdin.end(prompt);
    });
  }

  /** Fail closed if the session loaded anything beyond our tools (D6.5). */
  private checkIsolation(init: Record<string, unknown>, expectTools: boolean): string | null {
    const allowedInternal = new Set(
      this.opts.allowedInternalTools ?? DEFAULT_ALLOWED_INTERNAL_TOOLS,
    );
    const tools = Array.isArray(init.tools) ? (init.tools as string[]) : [];
    const servers = Array.isArray(init.mcp_servers)
      ? (init.mcp_servers as { name: string; status: string }[])
      : [];
    const foreign = tools.filter(
      (t) => !allowedInternal.has(t) && !t.startsWith(`mcp__${MCP_SERVER}__`),
    );
    if (foreign.length) return `unexpected tools were loaded: ${foreign.join(", ")}`;
    const otherServers = servers.filter((s) => s.name !== MCP_SERVER);
    if (otherServers.length)
      return `unexpected MCP servers: ${otherServers.map((s) => s.name).join(", ")}`;
    if (expectTools) {
      const ours = servers.find((s) => s.name === MCP_SERVER);
      if (!ours) return FALLBACK;
      if (ours && ours.status !== "connected" && ours.status !== "pending")
        return `the repository tools server did not connect (${ours.status})`;
    }
    return null;
  }

  private env(): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {};
    for (const [k, v] of Object.entries(process.env)) if (ENV_ALLOW.test(k)) env[k] = v;
    if (this.opts.allowApiKeyEnv) {
      for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"])
        if (process.env[k]) env[k] = process.env[k];
    }
    return { ...env, ...this.opts.env };
  }

  private exec(args: string[]): Promise<{ code: number | null; stdout: string }> {
    const [cmd, ...prefix] = this.command;
    return new Promise((resolve, reject) => {
      const child = spawn(cmd!, [...prefix, ...args], {
        env: this.env(),
        stdio: ["ignore", "pipe", "ignore"],
        windowsHide: true,
      });
      let stdout = "";
      child.stdout.on("data", (d) => {
        stdout += d;
      });
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, stdout }));
      setTimeout(() => child.kill(), 15_000).unref();
    });
  }
}

/** Best-effort cleanup that never masks the real error (Windows may hold the dir briefly). */
function removeQuietly(dir: string) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    // left for the OS temp cleaner
  }
}

/** `claude -p` takes one prompt: serialize multi-turn (repair) conversations into it. */
export function renderPrompt(messages: Message[]): string {
  if (messages.length === 1 && messages[0]!.role === "user") return messages[0]!.content;
  return messages
    .map((m) =>
      m.role === "user"
        ? m.content
        : `<your_previous_answer>\n${m.content}\n</your_previous_answer>`,
    )
    .join("\n\n");
}

function mapFailure(
  result: StreamResult | undefined,
  code: number | null,
  stderr: string,
): EngineError {
  const text = `${result?.result ?? ""}\n${stderr}`.toLowerCase();
  const detail = (result?.result ?? stderr).trim().slice(0, 500);
  if (
    /not logged in|authentication|unauthorized|invalid api key|oauth|please run \/login|login required/.test(
      text,
    )
  )
    return new EngineError("PROVIDER_AUTH_FAILED", "Claude Code is not logged in", {
      hint: "Run `claude auth login` and sign in with your Claude account.",
      details: detail,
    });
  if (/usage limit|rate limit|rate_limit|too many requests|limit reached|extra usage/.test(text))
    return new EngineError("PROVIDER_RATE_LIMITED", "Your Claude plan's usage limit was reached", {
      hint: "Wait for your limit to reset, then resume — finished stages are cached.",
      details: detail,
    });
  if (/overloaded|529|server_error|internal server error/.test(text))
    return new EngineError("PROVIDER_OVERLOADED", "Claude is overloaded right now", {
      hint: "Try again in a minute.",
      details: detail,
    });
  if (result?.subtype === "error_max_turns")
    return new EngineError("MODEL_OUTPUT_INVALID", "Claude ran out of turns before answering", {
      details: detail,
    });
  if (/prompt is too long|context length|too many tokens/.test(text))
    return new EngineError("MODEL_CONTEXT_EXCEEDED", "The change is too large for one request", {
      details: detail,
    });
  return new EngineError("PROVIDER_FAILED", `Claude Code failed (exit ${code ?? "?"})`, {
    details: detail,
  });
}
