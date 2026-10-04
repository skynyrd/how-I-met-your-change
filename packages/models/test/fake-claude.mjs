#!/usr/bin/env node
// Fake `claude` CLI for tests. Scenario from FAKE_CLAUDE (JSON array of replies,
// consumed in order via FAKE_CLAUDE_STATE). Logs each invocation to FAKE_CLAUDE_LOG.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);

if (args[0] === "--version") {
  console.log("2.1.288 (Claude Code)");
  process.exit(0);
}
if (args[0] === "auth" && args[1] === "status") {
  // FAKE_CLAUDE_AUTH_HANG: never answers, so the runner's own timeout stops it
  if (process.env.FAKE_CLAUDE_AUTH_HANG) {
    setInterval(() => {}, 60_000);
    await new Promise(() => {});
  }
  // FAKE_CLAUDE_AUTH_JSON / FAKE_CLAUDE_AUTH_EXIT print any answer with any exit code
  console.log(
    process.env.FAKE_CLAUDE_AUTH_JSON ??
      JSON.stringify({ loggedIn: true, authMethod: process.env.FAKE_CLAUDE_AUTH ?? "claude.ai" }),
  );
  process.exit(Number(process.env.FAKE_CLAUDE_AUTH_EXIT ?? 0));
}

let stdin = "";
for await (const chunk of process.stdin) stdin += chunk;

const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const log = process.env.FAKE_CLAUDE_LOG;
if (log)
  appendFileSync(
    log,
    `${JSON.stringify({ args, cwd: process.cwd(), stdin, system: readFileSync(flag("--system-prompt-file"), "utf8"), env: Object.keys(process.env) })}\n`,
  );

const scenario = JSON.parse(process.env.FAKE_CLAUDE ?? "[]");
const stateFile = process.env.FAKE_CLAUDE_STATE;
const n = stateFile && existsSync(stateFile) ? Number(readFileSync(stateFile, "utf8")) : 0;
if (stateFile) writeFileSync(stateFile, String(n + 1));
const reply = scenario[Math.min(n, scenario.length - 1)] ?? {};

// MCP servers from --mcp-config (unless the scenario simulates safe-mode dropping them)
const mcpCfg = flag("--mcp-config");
const dropsMcp = reply.safeModeDropsMcp && args.includes("--safe-mode");
const servers =
  mcpCfg && !dropsMcp ? Object.entries(JSON.parse(readFileSync(mcpCfg, "utf8")).mcpServers) : [];

const toolNames = [];
const rpc = async (url, method, params, id) => {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", ...(id === undefined ? {} : { id }), method, params }),
  });
  return res.status === 202 ? null : res.json();
};
for (const [name, cfg] of servers) {
  await rpc(
    cfg.url,
    "initialize",
    { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake" } },
    1,
  );
  await rpc(cfg.url, "notifications/initialized", {});
  const list = await rpc(cfg.url, "tools/list", {}, 2);
  toolNames.push(...list.result.tools.map((t) => `mcp__${name}__${t.name}`));
}

out({
  type: "system",
  subtype: "init",
  tools: reply.initTools ?? [
    ...(args.includes("--json-schema") ? ["StructuredOutput"] : []),
    ...toolNames,
  ],
  mcp_servers: reply.initServers ?? servers.map(([name]) => ({ name, status: "connected" })),
  model: reply.initModel ?? flag("--model"),
});

const toolResults = [];
for (const call of reply.toolCalls ?? []) {
  const [, cfg] = servers[0];
  const r = await rpc(
    cfg.url,
    "tools/call",
    { name: call.name, arguments: call.args },
    10 + toolResults.length,
  );
  toolResults.push(r.result.content[0].text);
  out({
    type: "assistant",
    message: {
      content: [{ type: "tool_use", name: `mcp__himyc__${call.name}`, input: call.args }],
    },
  });
}
if (reply.sleepMs) await new Promise((r) => setTimeout(r, reply.sleepMs));
for (const d of reply.deltas ?? [])
  out({ type: "stream_event", event: { delta: { type: "text_delta", text: d } } });

if (reply.exitWithoutResult) {
  process.stderr.write(reply.stderr ?? "boom");
  process.exit(reply.exitCode ?? 1);
}
out({
  type: "result",
  subtype: reply.subtype ?? "success",
  is_error: !!reply.isError,
  result: reply.text ?? (toolResults.length ? toolResults.join("\n---\n") : ""),
  ...(reply.structured !== undefined ? { structured_output: reply.structured } : {}),
  total_cost_usd: 0.0123,
  duration_ms: 42,
  usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 50 },
});
process.exit(reply.isError ? 1 : 0);
