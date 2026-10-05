import { spawn } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EngineError, modelLabel, toJsonSchema } from "@himyc/schema";
import { LATEST_MODELS } from "../catalog";
import { McpToolServer } from "../mcp-http";
import { generateValidated, type RawAttempt } from "../structured";
import { ToolExecutor } from "../tools";
import type {
  ActivityPhase,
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
  /** How long `claude --version` / `claude auth status` may take (default 15 s). */
  statusTimeoutMs?: number;
  /**
   * Where to write one diagnostics log per CLI call: timings and event types,
   * the arguments (without the prompt), stderr and the exit code. Never the
   * prompt or the answer.
   */
  logDir?: string;
  /** Report "silent" when the CLI has printed nothing for this long. */
  silenceMs?: number;
}

interface StreamResult {
  /** From the init event: the model Claude Code resolved `--model` to. */
  servedModel?: string;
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
    // `claude auth status --json` exits non-zero when nobody is logged in; its
    // JSON says `loggedIn` and how. Anything it doesn't say stays unknown.
    const auth = await this.exec(["auth", "status", "--json"]).catch(() => null);
    let parsed: { loggedIn?: unknown; authMethod?: unknown } = {};
    try {
      const v = JSON.parse(auth?.stdout || "{}") as unknown;
      if (v && typeof v === "object") parsed = v as typeof parsed;
    } catch {}
    const method = typeof parsed.authMethod === "string" ? parsed.authMethod : undefined;
    const v = version.stdout.trim();
    // (no exit code: it was killed after taking too long, which says nothing about the login)
    const failed = auth !== null && auth.code !== null && auth.code !== 0;
    if (parsed.loggedIn === false || method === "none" || failed)
      return {
        available: true,
        authenticated: false,
        detail: `${v} — not logged in`,
        fix: "Run `claude auth login` and sign in with your Claude account.",
      };
    if (!auth || (parsed.loggedIn !== true && !method))
      return {
        available: true,
        authenticated: "unknown",
        detail: `${v} — login not confirmed`,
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
      authenticated: true,
      detail: method ? `${v} — logged in via ${method}` : `${v} — logged in`,
      ...(billingNote ? { billingNote } : {}),
    };
  }

  async listModels(): Promise<ModelInfo[]> {
    const alias = (id: string, label: string, tier: ModelInfo["tier"]): ModelInfo => ({
      id,
      label,
      ...(tier ? { tier } : {}),
      ...(LATEST_MODELS[id] ? { latest: LATEST_MODELS[id] } : {}),
    });
    return [
      alias("opus", "Opus", "frontier"),
      alias("sonnet", "Sonnet", "balanced"),
      alias("haiku", "Haiku", "fast"),
      alias("fable", "Fable", "frontier"),
    ];
  }

  generateObject<T>(req: GenerateObjectRequest<T>): Promise<ObjectResult<T>> {
    const schema = toJsonSchema(req.schema);
    return generateValidated(req, (messages) => this.invoke(req, messages, schema));
  }

  async generateText(req: GenerateBase): Promise<TextResult> {
    const raw = await this.invoke(req, req.messages, undefined);
    return {
      text: raw.text ?? "",
      usage: raw.usage,
      toolTrace: raw.toolTrace,
      ...(raw.servedModel ? { servedModel: raw.servedModel } : {}),
    };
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
      if (req.effort) args.push("--effort", req.effort);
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
      if (typeof result.num_turns === "number") usage.turns = result.num_turns;
      const attempt: RawAttempt = { usage, toolTrace: tools?.trace ?? [] };
      if (result.servedModel) attempt.servedModel = result.servedModel;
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
    const schema = args.includes("--json-schema");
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
      const started = Date.now();
      const opened = this.openLog(req, args);
      const log = opened?.write;
      let lastOutput = Date.now();
      let phase: ActivityPhase = "launching";
      let outputChars = 0;
      let blockKind: "thinking" | "text" | "structured" | "tool" | null = null;
      let partialJson = "";
      let silentReported = false;
      /** What it was doing before it went quiet (for the timeout's reason). */
      let lastPhase: ActivityPhase = "launching";
      /** Claude Code's own API retries (rate limits, overload) and the last reason. */
      let retries = 0;
      let lastRetry: string | undefined;
      /** The model Claude Code reports in its init event ("claude-opus-5-5"). */
      let served: string | undefined;
      const activity = (next: ActivityPhase, detail?: string) => {
        phase = next;
        if (next !== "silent") lastPhase = next;
        req.onEvent?.({
          type: "activity",
          phase,
          elapsedMs: Date.now() - started,
          outputChars,
          ...(detail ? { detail } : {}),
          ...(served ? { model: served } : {}),
        });
      };
      activity(
        "launching",
        `claude --model ${req.model}${req.effort ? ` --effort ${req.effort}` : ""}`,
      );
      const watchdog = setInterval(
        () => {
          const quiet = Date.now() - lastOutput;
          if (quiet >= (this.opts.silenceMs ?? 45_000) && !silentReported) {
            silentReported = true;
            const tail = stderr.trim().split("\n").slice(-3).join(" · ").slice(0, 300);
            log?.({ t: Date.now() - started, silentForMs: quiet, stderrTail: tail });
            activity(
              "silent",
              phase === "launching"
                ? `Claude Code has not started answering after ${Math.round(quiet / 1000)}s${tail ? ` — ${tail}` : ""}`
                : `No output from Claude Code for ${Math.round(quiet / 1000)}s${tail ? ` — ${tail}` : ""}`,
            );
          } else if (phase !== "silent") {
            // a heartbeat, so elapsed time keeps moving in the UI
            activity(phase);
          }
        },
        Math.min(2000, Math.max(100, (this.opts.silenceMs ?? 45_000) / 3)),
      );
      const finish = (err: Error | null, value?: StreamResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearInterval(watchdog);
        log?.({
          t: Date.now() - started,
          end: err ? `error: ${err.message}` : "ok",
          exitCode: child.exitCode,
          stderrTail: stderr.slice(-2000),
        });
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
        } else resolve(served ? { ...value!, servedModel: served } : value!);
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
            timeoutError({
              waitedMs: Date.now() - started,
              quietMs: Date.now() - lastOutput,
              phase: lastPhase,
              outputChars,
              retries,
              ...(lastRetry ? { lastRetry } : {}),
              stderr,
              ...(opened ? { log: opened.file } : {}),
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
        lastOutput = Date.now();
        if (silentReported) silentReported = false;
        const isInit = ev.type === "system" && ev.subtype === "init";
        if (isInit && typeof ev.model === "string" && ev.model.trim())
          served = ev.model.trim().slice(0, 100);
        if (ev.type !== "stream_event" || phase === "launching")
          log?.({
            t: Date.now() - started,
            type: ev.type,
            subtype: ev.subtype,
            // the model's name only: never the prompt or the answer
            ...(isInit && served ? { model: served } : {}),
            // how much the call cost: counts only
            ...(ev.type === "result" ? usageCounts(ev) : {}),
          });
        if (isInit) {
          activity("started", `Claude Code started · ${modelLabel(served ?? req.model)}`);
          const problem = this.checkIsolation(ev, expectTools);
          if (problem === FALLBACK) finish(new IsolationFallback("our MCP server was not loaded"));
          else if (problem)
            finish(
              new EngineError("PROVIDER_FAILED", `Refusing to run: ${problem}`, {
                hint: "Update How I Met Your Change or Claude Code; the isolation check failed.",
              }),
            );
        } else if (ev.type === "system" && ev.subtype === "api_retry") {
          retries++;
          lastRetry =
            [ev.error, ev.error_status].filter(Boolean).join(" ").slice(0, 80) || undefined;
          req.onEvent?.({
            type: "retry",
            api: true,
            attempt: Number(ev.attempt ?? 1),
            reason: String(ev.error ?? "retry"),
          });
        } else if (ev.type === "stream_event") {
          const se = ev.event as
            | {
                type?: string;
                content_block?: { type?: string; name?: string };
                delta?: { type?: string; text?: string; partial_json?: string; thinking?: string };
              }
            | undefined;
          if (se?.type === "content_block_start") {
            const b = se.content_block;
            blockKind =
              b?.type === "thinking" || b?.type === "redacted_thinking"
                ? "thinking"
                : b?.type === "tool_use"
                  ? b.name === "StructuredOutput"
                    ? "structured"
                    : "tool"
                  : "text";
            activity(
              blockKind === "thinking"
                ? "thinking"
                : blockKind === "tool"
                  ? "using-tool"
                  : "writing",
              blockKind === "tool" ? b?.name?.replace(`mcp__${MCP_SERVER}__`, "") : undefined,
            );
          }
          const delta = se?.delta;
          if (delta?.type === "text_delta" && delta.text) {
            outputChars += delta.text.length;
            req.onEvent?.({ type: "text", delta: delta.text });
            if (schema && blockKind === "text") {
              partialJson += delta.text;
              req.onEvent?.({ type: "partial", json: partialJson });
            }
          } else if (delta?.type === "input_json_delta" && delta.partial_json) {
            if (blockKind === "structured") {
              outputChars += delta.partial_json.length;
              partialJson += delta.partial_json;
              req.onEvent?.({ type: "partial", json: partialJson });
            }
          } else if (delta?.type === "thinking_delta" && delta.thinking) {
            outputChars += delta.thinking.length;
          }
        } else if (ev.type === "assistant" && phase !== "writing" && phase !== "using-tool") {
          activity("writing");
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

  /** One JSON-lines diagnostics file per call; keeps the newest 60. */
  private openLog(
    req: GenerateBase,
    args: string[],
  ): { write: (entry: object) => void; file: string } | undefined {
    const dir = this.opts.logDir;
    if (!dir) return undefined;
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const old = readdirSync(dir)
        .filter((f) => f.endsWith(".jsonl"))
        .sort();
      for (const f of old.slice(0, Math.max(0, old.length - 59))) removeQuietly(join(dir, f));
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const file = join(
        dir,
        `${stamp}-${(req.meta?.stage ?? "call").replace(/[^\w-]/g, "_")}.jsonl`,
      );
      const write = (entry: object) => {
        try {
          appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
        } catch {}
      };
      // the prompt goes over stdin and the system prompt is a file: neither is logged
      write({
        t: 0,
        command: this.command.join(" "),
        args: args.map((a, i) => (args[i - 1] === "--json-schema" ? "<schema>" : a)),
      });
      return { write, file };
    } catch {
      return undefined;
    }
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
      // a call we stopped for taking too long has no answer, whatever exit code
      // the OS reports for it (Windows reports 1 for a killed process)
      let timedOut = false;
      child.on("error", reject);
      child.on("close", (code) => resolve({ code: timedOut ? null : code, stdout }));
      setTimeout(() => {
        timedOut = true;
        child.kill();
      }, this.opts.statusTimeoutMs ?? 15_000).unref();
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

const minutes = (ms: number) => {
  const s = Math.round(ms / 1000);
  return s < 90 ? `${s}s` : `${Math.round(s / 60)} min`;
};

/**
 * "Claude Code took too long to answer", with what it was doing when the time
 * ran out: it never started, it went quiet, it was still thinking or writing,
 * or Claude Code kept retrying the API (rate limits, overload).
 */
export function timeoutError(t: {
  waitedMs: number;
  quietMs: number;
  phase: ActivityPhase;
  outputChars: number;
  retries: number;
  lastRetry?: string;
  stderr: string;
  log?: string;
}): EngineError {
  const chars = t.outputChars.toLocaleString("en");
  const doing =
    t.phase === "launching" || t.phase === "queued"
      ? "Claude Code never started answering"
      : t.quietMs >= 60_000
        ? `Claude Code had printed nothing for the last ${minutes(t.quietMs)}`
        : t.phase === "thinking"
          ? `the model was still thinking (${chars} characters so far)`
          : t.phase === "writing"
            ? `the model was still writing its answer (${chars} characters so far)`
            : t.phase === "using-tool"
              ? "the model was still reading the repository"
              : "Claude Code had started but not answered";
  const retried = t.retries
    ? `; Claude Code retried the API ${t.retries} time${t.retries === 1 ? "" : "s"}${t.lastRetry ? ` (${t.lastRetry})` : ""}`
    : "";
  const stderr = t.stderr.trim().split("\n").slice(-3).join(" · ").slice(0, 300);
  return new EngineError(
    "PROVIDER_FAILED",
    `Claude Code took too long to answer: no answer after ${minutes(t.waitedMs)}`,
    {
      hint: t.retries
        ? "Anthropic's API was busy or limiting requests. Try again in a few minutes: finished stages are kept."
        : t.phase === "launching"
          ? 'Claude Code never started: run `claude -p "hi"` in a terminal, it may be asking for a login or a confirmation.'
          : "Try again: finished stages are kept. A lower effort or a smaller change answers sooner.",
      details: {
        reason: "timeout",
        doing: `${doing}${retried}`,
        waitedMs: t.waitedMs,
        ...(stderr ? { stderr } : {}),
        ...(t.log ? { log: t.log } : {}),
      },
    },
  );
}

/** Token counts and turns of a `result` event, for the diagnostics log (numbers only). */
function usageCounts(ev: Record<string, unknown>): Record<string, number> {
  const u = (ev.usage ?? {}) as Record<string, unknown>;
  const out: Record<string, number> = {};
  for (const [from, to] of [
    ["input_tokens", "inputTokens"],
    ["cache_read_input_tokens", "cacheReadTokens"],
    ["cache_creation_input_tokens", "cacheWriteTokens"],
    ["output_tokens", "outputTokens"],
  ] as const)
    if (typeof u[from] === "number") out[to] = u[from] as number;
  if (typeof ev.num_turns === "number") out.turns = ev.num_turns;
  if (typeof ev.total_cost_usd === "number") out.costUsd = ev.total_cost_usd;
  return out;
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
