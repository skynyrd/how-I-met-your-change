import { request } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { McpToolServer, type ToolDef, ToolExecutor } from "../src";

const echo: ToolDef = {
  name: "read_file",
  description: "Read a file",
  input: z.object({ path: z.string() }),
  run: async (args) => `contents of ${(args as { path: string }).path}`,
};

/** Raw HTTP, so tests can set Host and stream large bodies (fetch forbids both). */
function raw(
  url: string,
  opts: { method?: string; host?: string; body?: string | Buffer } = {},
): Promise<{ status: number; body: string }> {
  const u = new URL(url);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: u.hostname,
        port: u.port,
        path: u.pathname,
        method: opts.method ?? "POST",
        // one connection for each request: no socket goes back to a keep-alive pool between tests
        agent: false,
        headers: {
          "content-type": "application/json",
          ...(opts.host ? { host: opts.host } : {}),
        },
      },
      (res) => {
        let body = "";
        res.on("data", (d) => {
          body += d;
        });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
      },
    );
    req.on("error", reject);
    // The server may close the connection while a large body is still being written (the 1 MB
    // test). A write error that comes after the answer once failed a CI run as an unhandled EPIPE:
    // the socket keeps a listener of its own. Errors of the request still reject above.
    req.on("socket", (socket) => socket.on("error", () => {}));
    req.end(opts.body);
  });
}

describe("McpToolServer", () => {
  let server: McpToolServer;
  let url: string;
  let executor: ToolExecutor;

  const rpc = async (msg: unknown) => {
    const r = await raw(url, { body: JSON.stringify(msg) });
    return { status: r.status, json: r.body ? JSON.parse(r.body) : undefined };
  };

  beforeEach(async () => {
    executor = new ToolExecutor([echo], { maxCalls: 2, maxBytes: 10_000 });
    server = new McpToolServer(executor, "repo");
    url = await server.start();
  });
  afterEach(() => server.stop());

  it("listens on loopback under an unguessable path", () => {
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp\/[0-9a-f]{48}$/);
    expect(JSON.parse(server.mcpConfig())).toEqual({ mcpServers: { repo: { type: "http", url } } });
  });

  it("uses a different secret path per server", async () => {
    const other = new McpToolServer(executor);
    const otherUrl = await other.start();
    try {
      expect(otherUrl.split("/").pop()).not.toBe(url.split("/").pop());
      // one server's secret does not open another
      const path = new URL(url).pathname;
      expect((await raw(new URL(path, otherUrl).toString(), { body: "{}" })).status).toBe(404);
    } finally {
      await other.stop();
    }
  });

  it.each([
    "evil.example",
    "evil.example:80",
    `localhost:${0}`,
    "127.0.0.1.evil.example:80",
    "127.0.0.1",
  ])("rejects Host %j (DNS rebinding)", async (host) => {
    const r = await raw(url, {
      host,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    });
    expect(r.status).toBe(403);
  });

  it("answers DELETE (session end) and refuses other methods", async () => {
    expect((await raw(url, { method: "DELETE" })).status).toBe(200);
    expect((await raw(url, { method: "PUT", body: "{}" })).status).toBe(405);
  });

  it("returns a JSON-RPC parse error for malformed JSON", async () => {
    const r = await raw(url, { body: "{not json" });
    expect(r.status).toBe(400);
    expect(JSON.parse(r.body)).toEqual({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700, message: "Parse error" },
    });
  });

  it("refuses bodies over 1 MB", async () => {
    const r = await raw(url, { body: Buffer.alloc(1_100_000, 0x20) }).catch((e: Error) => e);
    // the server may reset the connection while the client is still writing
    if (r instanceof Error) expect((r as NodeJS.ErrnoException).code).toMatch(/ECONNRESET|EPIPE/);
    else expect(r.status).toBe(413);
  });

  it("falls back to a supported protocol version", async () => {
    const { json } = await rpc({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "1999-01-01" },
    });
    expect(json.result).toMatchObject({
      protocolVersion: "2025-06-18",
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: "repo" },
    });
  });

  it("acknowledges notifications with 202 and no body", async () => {
    for (const method of ["notifications/initialized", "notifications/cancelled", "nope/unknown"]) {
      const r = await raw(url, { body: JSON.stringify({ jsonrpc: "2.0", method }) });
      expect(r).toEqual({ status: 202, body: "" });
    }
  });

  it("answers pings and unknown methods", async () => {
    expect((await rpc({ jsonrpc: "2.0", id: "a", method: "ping" })).json).toEqual({
      jsonrpc: "2.0",
      id: "a",
      result: {},
    });
    expect((await rpc({ jsonrpc: "2.0", id: 7, method: "resources/list" })).json).toEqual({
      jsonrpc: "2.0",
      id: 7,
      error: { code: -32601, message: "Method not found: resources/list" },
    });
  });

  it("answers a batch with an array, leaving out notifications", async () => {
    const { status, json } = await rpc([
      { jsonrpc: "2.0", id: 1, method: "ping" },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
    ]);
    expect(status).toBe(200);
    expect(json.map((r: { id: number }) => r.id)).toEqual([1, 2]);
    expect(json[1].result.tools[0]).toMatchObject({
      name: "read_file",
      inputSchema: { type: "object", properties: { path: { type: "string" } } },
    });
  });

  it("runs tools within the budget and reports errors as results", async () => {
    const call = (id: number, name: string, args: unknown) =>
      rpc({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
    expect((await call(1, "read_file", { path: "a.ts" })).json.result).toEqual({
      content: [{ type: "text", text: "contents of a.ts" }],
      isError: false,
    });
    const unknown = (await call(2, "write_file", { path: "a.ts" })).json.result;
    expect(unknown.isError).toBe(true);
    expect(unknown.content[0].text).toContain("Unknown tool");
    const spent = (await call(3, "read_file", { path: "b.ts" })).json.result;
    expect(spent).toMatchObject({ isError: true });
    expect(spent.content[0].text).toContain("budget exhausted");
    expect(executor.trace.map((t) => t.tool)).toEqual(["read_file", "write_file", "read_file"]);
  });

  it("treats a missing tool name or arguments as an error result, not a crash", async () => {
    const { json } = await rpc({ jsonrpc: "2.0", id: 1, method: "tools/call" });
    expect(json.result.isError).toBe(true);
  });
});

describe("McpToolServer.stop", () => {
  it("aborts tools still running and stops listening", async () => {
    let seen: AbortSignal | undefined;
    let entered!: () => void;
    const started = new Promise<void>((r) => {
      entered = r;
    });
    const slow: ToolDef = {
      ...echo,
      name: "slow",
      run: (_a, signal) =>
        new Promise((resolve) => {
          seen = signal;
          entered();
          signal.addEventListener("abort", () => resolve("aborted"));
        }),
    };
    const server = new McpToolServer(new ToolExecutor([slow], { maxCalls: 5, maxBytes: 1000 }));
    const url = await server.start();
    const pending = raw(url, {
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "slow", arguments: { path: "x" } },
      }),
    }).catch((e: Error) => e);
    await started;
    await server.stop();
    expect(seen?.aborted).toBe(true);
    await pending;
    await expect(raw(url, { body: "{}" })).rejects.toMatchObject({ code: "ECONNREFUSED" });
  });

  it("can be stopped before it was started", async () => {
    await expect(
      new McpToolServer(new ToolExecutor([], { maxCalls: 1, maxBytes: 1 })).stop(),
    ).resolves.toBeUndefined();
  });
});
