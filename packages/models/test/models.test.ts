import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  ClaudeCodeRunner,
  capEffort,
  extractJson,
  FakeRunner,
  McpToolServer,
  ModelRouter,
  renderPrompt,
  type ToolDef,
  ToolExecutor,
  timeoutError,
} from "../src";

const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
const Answer = z.object({ answer: z.string(), n: z.number() });

function fake(scenario: unknown[], extraEnv: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "himyc-fake-"));
  const log = join(dir, "log.jsonl");
  const runner = new ClaudeCodeRunner({
    command: [process.execPath, FAKE],
    env: {
      FAKE_CLAUDE: JSON.stringify(scenario),
      FAKE_CLAUDE_STATE: join(dir, "state"),
      FAKE_CLAUDE_LOG: log,
      ...extraEnv,
    },
  });
  const calls = () =>
    readFileSync(log, "utf8")
      .trim()
      .split("\n")
      .map(
        (l) =>
          JSON.parse(l) as {
            args: string[];
            cwd: string;
            stdin: string;
            system: string;
            env: string[];
          },
      );
  return { runner, calls };
}

const base = {
  model: "opus",
  system: "You explain changes.",
  messages: [{ role: "user" as const, content: "Explain U1." }],
};

const echoTool: ToolDef = {
  name: "read_file",
  description: "Read a file",
  input: z.object({ path: z.string() }),
  run: async (args) => `contents of ${(args as { path: string }).path}`,
};

describe("ClaudeCodeRunner (against a fake claude)", () => {
  it("runs locked down and returns validated structured output", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-should-not-leak";
    process.env.GITHUB_TOKEN = "ghp_should-not-leak";
    const { runner, calls } = fake([{ structured: { answer: "ok", n: 1 } }]);
    const r = await runner.generateObject({ ...base, schema: Answer, schemaName: "answer" });
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.GITHUB_TOKEN;

    expect(r.value).toEqual({ answer: "ok", n: 1 });
    expect(r.repaired).toBe(false);
    expect(r.usage).toMatchObject({
      costKind: "subscription-estimate",
      costUsd: 0.0123,
      inputTokens: 150,
      outputTokens: 20,
    });

    const [c] = calls();
    expect(c!.cwd).not.toBe(process.cwd());
    expect(c!.cwd).toContain("himyc-claude-");
    expect(c!.stdin).toBe("Explain U1.");
    expect(c!.system).toBe("You explain changes.");
    const a = c!.args;
    expect(a.slice(a.indexOf("--tools"), a.indexOf("--tools") + 2)).toEqual(["--tools", ""]);
    for (const f of [
      "-p",
      "--safe-mode",
      "--strict-mcp-config",
      "--disable-slash-commands",
      "--no-session-persistence",
      "--json-schema",
    ])
      expect(a).toContain(f);
    expect(a.slice(a.indexOf("--disallowedTools"), a.indexOf("--disallowedTools") + 2)).toEqual([
      "--disallowedTools",
      "mcp__*",
    ]);
    expect(a).not.toContain("--bare");
    expect(JSON.parse(a[a.indexOf("--json-schema") + 1]!)).toMatchObject({
      type: "object",
      required: ["answer", "n"],
    });
    expect(c!.env).not.toContain("ANTHROPIC_API_KEY");
    expect(c!.env).not.toContain("GITHUB_TOKEN");
  });

  it("repairs invalid output once, with the problems in the prompt", async () => {
    const { runner, calls } = fake([
      { structured: { answer: 3 } },
      { structured: { answer: "fixed", n: 2 } },
    ]);
    const r = await runner.generateObject({ ...base, schema: Answer, schemaName: "answer" });
    expect(r.value).toEqual({ answer: "fixed", n: 2 });
    expect(r.repaired).toBe(true);
    expect(r.usage.costUsd).toBeCloseTo(0.0246);
    const second = calls()[1]!.stdin;
    expect(second).toContain("<your_previous_answer>");
    expect(second).toContain("answer:");
    expect(second).toContain("n:");
  });

  it("runs semantic validation through the same repair loop", async () => {
    const { runner } = fake([
      { structured: { answer: "U9", n: 1 } },
      { structured: { answer: "U1", n: 1 } },
    ]);
    const r = await runner.generateObject({
      ...base,
      schema: Answer,
      schemaName: "answer",
      validate: (v) => (v.answer === "U9" ? ["unit U9 does not exist"] : []),
    });
    expect(r.value.answer).toBe("U1");
  });

  it("reports the model Claude Code says is answering", async () => {
    const { runner } = fake([
      { initModel: "claude-opus-5-5", structured: { answer: "ok", n: 1 } },
      { initModel: "claude-sonnet-5-5", text: "Hi" },
    ]);
    const activity: { phase: string; model?: string; detail?: string }[] = [];
    const r = await runner.generateObject({
      ...base,
      schema: Answer,
      schemaName: "answer",
      onEvent: (e) => e.type === "activity" && activity.push(e),
    });
    expect(r.servedModel).toBe("claude-opus-5-5");
    const started = activity.find((a) => a.phase === "started")!;
    expect(started.model).toBe("claude-opus-5-5");
    expect(started.detail).toBe("Claude Code started · Opus 5.5");
    expect(activity[0]!.model).toBeUndefined(); // not known while launching
    expect((await runner.generateText({ ...base, model: "sonnet" })).servedModel).toBe(
      "claude-sonnet-5-5",
    );
  });

  it("logs the served model's name, never the prompt", async () => {
    const dir = mkdtempSync(join(tmpdir(), "himyc-logs-"));
    const runner = new ClaudeCodeRunner({
      command: [process.execPath, FAKE],
      logDir: dir,
      env: {
        FAKE_CLAUDE: JSON.stringify([{ initModel: "claude-haiku-4-5-20251001", text: "x" }]),
      },
    });
    await runner.generateText({ ...base, model: "haiku", meta: { stage: "triage:1" } });
    const [file] = readdirSync(dir);
    const text = readFileSync(join(dir, file!), "utf8");
    expect(text).toContain('"model":"claude-haiku-4-5-20251001"');
    expect(text).not.toContain("Explain U1.");
  });

  it("never pays for a second call just for advice", async () => {
    const { runner, calls } = fake([
      { structured: { answer: "a very long answer", n: 1 } },
      { structured: { answer: "unused", n: 2 } },
    ]);
    const r = await runner.generateObject({
      ...base,
      schema: Answer,
      schemaName: "answer",
      advise: (v) => (v.answer.length > 5 ? [`answer is ${v.answer.length} characters`] : []),
    });
    expect(r.value).toEqual({ answer: "a very long answer", n: 1 });
    expect(r.repaired).toBe(false);
    expect(calls()).toHaveLength(1);
  });

  it("lists the advice in a repair that a hard problem needs anyway", async () => {
    const { runner, calls } = fake([
      { structured: { answer: "too long", n: -1 } },
      { structured: { answer: "still long", n: 2 } },
    ]);
    const r = await runner.generateObject({
      ...base,
      schema: Answer,
      schemaName: "answer",
      validate: (v) => (v.n < 0 ? ["n must be positive"] : []),
      advise: (v) => (v.answer.length > 5 ? ["shorter, please"] : []),
    });
    // the repaired answer is taken with whatever advice is left
    expect(r.value).toEqual({ answer: "still long", n: 2 });
    expect(r.repaired).toBe(true);
    expect(calls()).toHaveLength(2);
    expect(calls()[1]!.stdin).toContain("- n must be positive\n- shorter, please");
  });

  it("gives up after one repair", async () => {
    const { runner } = fake([{ structured: { nope: true } }]);
    await expect(
      runner.generateObject({ ...base, schema: Answer, schemaName: "answer" }),
    ).rejects.toMatchObject({
      code: "MODEL_OUTPUT_INVALID",
    });
  });

  it("falls back to JSON in text when no structured output is present", async () => {
    const { runner } = fake([{ text: 'Here you go:\n```json\n{"answer":"t","n":3}\n```' }]);
    expect(
      (await runner.generateObject({ ...base, schema: Answer, schemaName: "answer" })).value,
    ).toEqual({ answer: "t", n: 3 });
  });

  it("refuses to run when isolation fails", async () => {
    const { runner } = fake([{ initTools: ["Bash", "Read"], structured: { answer: "x", n: 1 } }]);
    await expect(
      runner.generateObject({ ...base, schema: Answer, schemaName: "answer" }),
    ).rejects.toMatchObject({
      code: "PROVIDER_FAILED",
      message: expect.stringContaining("unexpected tools were loaded: Bash, Read"),
    });
  });

  it("serves read-only tools over MCP within a budget", async () => {
    const { runner, calls } = fake([
      {
        toolCalls: [
          { name: "read_file", args: { path: "a.ts" } },
          { name: "read_file", args: { path: "b.ts" } },
          { name: "read_file", args: { path: "c.ts" } },
        ],
        structured: { answer: "done", n: 3 },
      },
    ]);
    const events: string[] = [];
    const r = await runner.generateObject({
      ...base,
      schema: Answer,
      schemaName: "answer",
      tools: { defs: [echoTool], budget: { maxCalls: 2, maxBytes: 10_000 } },
      onEvent: (e) => e.type === "tool" && events.push(`${e.call.tool}:${e.call.error ?? "ok"}`),
    });
    expect(r.toolTrace.map((t) => t.error ?? (t.args as { path: string }).path)).toEqual([
      "a.ts",
      "b.ts",
      "budget",
    ]);
    expect(events).toEqual(["read_file:ok", "read_file:ok", "read_file:budget"]);
    const a = calls()[0]!.args;
    expect(a).toContain("--mcp-config");
    expect(a.slice(a.indexOf("--allowedTools"), a.indexOf("--allowedTools") + 2)).toEqual([
      "--allowedTools",
      "mcp__himyc",
    ]);
    expect(a).not.toContain("--disallowedTools");
  });

  it("falls back to --restricted when safe mode drops our MCP server", async () => {
    const { runner, calls } = fake([{ safeModeDropsMcp: true, structured: { answer: "x", n: 1 } }]);
    await runner.generateObject({
      ...base,
      schema: Answer,
      schemaName: "answer",
      tools: { defs: [echoTool], budget: { maxCalls: 2, maxBytes: 1000 } },
    });
    const [first, second] = calls();
    expect(first!.args).toContain("--safe-mode");
    expect(second!.args).toContain("--restricted");
    expect(second!.args).not.toContain("--safe-mode");
  });

  it.each([
    [{ isError: true, text: "Not logged in · Please run /login" }, "PROVIDER_AUTH_FAILED"],
    [{ isError: true, text: "Claude AI usage limit reached|1760000000" }, "PROVIDER_RATE_LIMITED"],
    [{ isError: true, text: "API Error: 529 Overloaded" }, "PROVIDER_OVERLOADED"],
    [{ isError: true, subtype: "error_max_turns", text: "" }, "MODEL_OUTPUT_INVALID"],
    [{ exitWithoutResult: true, stderr: "segfault" }, "PROVIDER_FAILED"],
  ])("maps failures %#", async (reply, code) => {
    const { runner } = fake([reply]);
    await expect(runner.generateText(base)).rejects.toMatchObject({ code });
  });

  it("reports a missing binary", async () => {
    const r = new ClaudeCodeRunner({ command: ["/nonexistent/claude-binary"] });
    await expect(r.generateText(base)).rejects.toMatchObject({ code: "PROVIDER_NOT_INSTALLED" });
    expect((await r.status()).available).toBe(false);
  });

  it("can be cancelled", async () => {
    const { runner } = fake([{ sleepMs: 5000, text: "late" }]);
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 200);
    await expect(runner.generateText({ ...base, signal: ac.signal })).rejects.toMatchObject({
      code: "CANCELLED",
    });
  });

  it("streams text deltas", async () => {
    const { runner, calls } = fake([{ deltas: ["Hel", "lo"], text: "Hello" }]);
    const deltas: string[] = [];
    const r = await runner.generateText({
      ...base,
      onEvent: (e) => e.type === "text" && deltas.push(e.delta),
    });
    expect(r.text).toBe("Hello");
    expect(deltas).toEqual(["Hel", "lo"]);
    expect(calls()[0]!.args).toContain("--include-partial-messages");
  });

  it("reports login status and billing", async () => {
    expect(await fake([], { FAKE_CLAUDE_AUTH: "claude.ai" }).runner.status()).toMatchObject({
      available: true,
      authenticated: true,
      billingNote: "Uses your Claude plan's usage limits.",
    });
    expect(await fake([], { FAKE_CLAUDE_AUTH: "api_key" }).runner.status()).toMatchObject({
      billingNote: expect.stringContaining("Console"),
    });
    expect(await fake([], { FAKE_CLAUDE_AUTH: "none" }).runner.status()).toMatchObject({
      authenticated: false,
      fix: expect.stringContaining("claude auth login"),
    });
  });

  it("is honest about the login: logged out, failed, and not confirmed", async () => {
    const status = (json: string, exit: number) =>
      fake([], {
        FAKE_CLAUDE_AUTH_JSON: json,
        FAKE_CLAUDE_AUTH_EXIT: String(exit),
      }).runner.status();
    // `claude auth status` says nobody is logged in, and exits 1
    expect(await status(JSON.stringify({ loggedIn: false }), 1)).toMatchObject({
      available: true,
      authenticated: false,
      detail: expect.stringContaining("not logged in"),
      fix: expect.stringContaining("Run `claude auth login`"),
    });
    // a non-zero exit alone means not logged in too
    expect((await status(JSON.stringify({ authMethod: "claude.ai" }), 1)).authenticated).toBe(
      false,
    );
    // it answers, but says nothing: a neutral unknown, never "logged in via unknown"
    const unknown = await status("{}", 0);
    expect(unknown).toMatchObject({ available: true, authenticated: "unknown" });
    expect(unknown.detail).toContain("login not confirmed");
    expect(unknown.detail).not.toMatch(/logged in via|unknown/);
    expect(unknown.fix).toBeUndefined();
    // killed before it answered (no exit code): unknown, not "logged out"
    const killed = await new ClaudeCodeRunner({
      command: [process.execPath, FAKE],
      env: { FAKE_CLAUDE_AUTH_HANG: "1" },
      statusTimeoutMs: 500,
    }).status();
    expect(killed).toMatchObject({ available: true, authenticated: "unknown" });
    expect(killed.fix).toBeUndefined();
    // logged in without saying how
    expect(await status(JSON.stringify({ loggedIn: true }), 0)).toMatchObject({
      authenticated: true,
      detail: expect.stringMatching(/logged in$/),
    });
  });
});

describe("building blocks", () => {
  it("extracts JSON from model text", () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
    expect(extractJson('Sure!\n```json\n{"a":[1,2]}\n```\nDone')).toEqual({ a: [1, 2] });
    expect(extractJson('prefix {"a": "}"} suffix')).toEqual({ a: "}" });
    expect(extractJson('{"a":1,}')).toEqual({ a: 1 });
    expect(() => extractJson("no json here")).toThrow();
  });

  it("renders multi-turn repair prompts", () => {
    expect(renderPrompt([{ role: "user", content: "x" }])).toBe("x");
    expect(
      renderPrompt([
        { role: "user", content: "q" },
        { role: "assistant", content: "a" },
        { role: "user", content: "fix" },
      ]),
    ).toBe("q\n\n<your_previous_answer>\na\n</your_previous_answer>\n\nfix");
  });

  it("enforces byte budgets and validates tool arguments", async () => {
    const big: ToolDef = { ...echoTool, run: async () => "x".repeat(100) };
    const ex = new ToolExecutor([big], { maxCalls: 10, maxBytes: 150 }, undefined);
    const s = new AbortController().signal;
    expect((await ex.call("read_file", { path: "a" }, s)).text).toHaveLength(100);
    expect((await ex.call("read_file", { path: "b" }, s)).text).toContain("truncated");
    expect((await ex.call("read_file", { path: "c" }, s)).isError).toBe(true);
    const ex2 = new ToolExecutor([big], { maxCalls: 10, maxBytes: 1000 });
    expect((await ex2.call("read_file", { nope: 1 }, s)).text).toContain("Invalid arguments");
    expect((await ex2.call("write_file", {}, s)).text).toContain("Unknown tool");
  });

  it("MCP server rejects wrong paths and hosts", async () => {
    const server = new McpToolServer(new ToolExecutor([echoTool], { maxCalls: 1, maxBytes: 100 }));
    const url = await server.start();
    const post = (u: string, headers: Record<string, string> = {}) =>
      fetch(u, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: "{}",
      });
    expect((await post(url.replace(/[0-9a-f]{48}$/, "wrong"))).status).toBe(404);
    expect((await fetch(url)).status).toBe(405);
    const init = await fetch(url, {
      method: "POST",
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18" },
      }),
    });
    expect(
      ((await init.json()) as { result: { protocolVersion: string } }).result.protocolVersion,
    ).toBe("2025-06-18");
    expect(JSON.parse(server.mcpConfig()).mcpServers.himyc.type).toBe("http");
    // every tool says it only reads, so Claude Code may run several in one turn
    const list = await fetch(url, {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    });
    const { tools } = ((await list.json()) as { result: { tools: { annotations: object }[] } })
      .result;
    expect(tools[0]!.annotations).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    });
    await server.stop();
  });

  it("routes roles to models and limits concurrency", async () => {
    let active = 0;
    let peak = 0;
    const runner = new FakeRunner(async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 20));
      active--;
      return { text: "ok" };
    });
    const router = new ModelRouter(
      new Map([["fake", runner]]),
      {
        runner: "fake",
        default: "big",
        roles: { light: "small" },
      },
      { fake: 2 },
    );
    expect(router.for("light").model).toBe("small");
    expect(router.for("analysis").model).toBe("big");
    await Promise.all(
      Array.from({ length: 5 }, () =>
        router.for("writing").generateText({ system: "", messages: [] }),
      ),
    );
    expect(peak).toBe(2);
    expect(runner.calls.every((c) => c.model === "big")).toBe(true);
  });

  it("tells the owner which model answered for an alias", async () => {
    const seen: [string, string][] = [];
    const runner = new FakeRunner(() => ({ text: "ok", servedModel: "claude-opus-5-5" }));
    const router = new ModelRouter(
      new Map([["fake", runner]]),
      { runner: "fake", default: "opus", roles: {} },
      {},
      { onServed: (requested, served) => seen.push([requested, served]) },
    );
    const r = await router.for("writing").generateText({ system: "", messages: [] });
    expect(r.servedModel).toBe("claude-opus-5-5");
    expect(seen).toEqual([["opus", "claude-opus-5-5"]]);
  });

  it("caps the effort of narrow calls without ever raising it", async () => {
    expect(capEffort("max", "high")).toBe("high");
    expect(capEffort("xhigh", "high")).toBe("high");
    expect(capEffort("medium", "high")).toBe("medium");
    expect(capEffort(undefined, "high")).toBeUndefined(); // the default already is high
    expect(capEffort(undefined, "low")).toBe("low");
    expect(capEffort("xhigh", undefined)).toBe("xhigh");
    const runner = new FakeRunner(() => ({ text: "ok" }));
    const router = new ModelRouter(new Map([["fake", runner]]), {
      runner: "fake",
      default: "big",
      roles: {},
      effort: { writing: "xhigh" },
    });
    expect(router.for("writing").effort).toBe("xhigh");
    const capped = router.for("writing", { effortCap: "high" });
    expect(capped.effort).toBe("high");
    await capped.generateText({ system: "", messages: [] });
    expect(runner.calls[0]!.effort).toBe("high");
  });

  it("fails clearly when the profile's runner is missing", () => {
    const router = new ModelRouter(new Map(), {
      runner: "claude-code-cli",
      default: "opus",
      roles: {},
    });
    expect(() => router.for("analysis")).toThrow(/not available/);
  });
});

describe("a call that takes too long", () => {
  const base = { waitedMs: 600_000, quietMs: 5_000, outputChars: 48_210, retries: 0, stderr: "" };
  it("says what Claude Code was doing when the time ran out", () => {
    const never = timeoutError({ ...base, phase: "launching", quietMs: 600_000 });
    expect(never.message).toBe("Claude Code took too long to answer: no answer after 10 min");
    expect(never.details).toMatchObject({ doing: "Claude Code never started answering" });
    expect(never.hint).toContain('claude -p "hi"');
    expect(timeoutError({ ...base, phase: "thinking" }).details).toMatchObject({
      doing: "the model was still thinking (48,210 characters so far)",
    });
    expect(timeoutError({ ...base, phase: "writing", quietMs: 240_000 }).details).toMatchObject({
      doing: "Claude Code had printed nothing for the last 4 min",
    });
  });
});
