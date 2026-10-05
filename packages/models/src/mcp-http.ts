import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { ToolExecutor } from "./tools";

const SUPPORTED = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const MAX_BODY = 1_000_000;

interface JsonRpc {
  jsonrpc: "2.0";
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

/**
 * A minimal MCP "Streamable HTTP" server exposing one ToolExecutor, bound to
 * 127.0.0.1 on a random port under an unguessable path. Lives for one model
 * call. Responses are plain JSON (no SSE), which the spec allows.
 */
export class McpToolServer {
  private server: Server | undefined;
  private readonly token = randomBytes(24).toString("hex");
  private readonly abort = new AbortController();
  url = "";

  constructor(
    private readonly tools: ToolExecutor,
    private readonly name = "himyc",
  ) {}

  async start(): Promise<string> {
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((resolve) => this.server!.listen(0, "127.0.0.1", resolve));
    const { port } = this.server.address() as AddressInfo;
    this.url = `http://127.0.0.1:${port}/mcp/${this.token}`;
    return this.url;
  }

  /** `--mcp-config` JSON for Claude Code. */
  mcpConfig(): string {
    return JSON.stringify({ mcpServers: { [this.name]: { type: "http", url: this.url } } });
  }

  async stop(): Promise<void> {
    this.abort.abort();
    if (!this.server) return;
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server!.close(() => resolve()));
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    if (req.url !== `/mcp/${this.token}`) return send(res, 404, { error: "not found" });
    const host = req.headers.host ?? "";
    if (!/^127\.0\.0\.1:\d+$/.test(host)) return send(res, 403, { error: "bad host" });
    if (req.method === "DELETE") return send(res, 200, {});
    if (req.method !== "POST") return send(res, 405, { error: "method not allowed" });

    let body = "";
    for await (const chunk of req) {
      body += chunk;
      if (body.length > MAX_BODY) return send(res, 413, { error: "too large" });
    }
    let msg: JsonRpc | JsonRpc[];
    try {
      msg = JSON.parse(body);
    } catch {
      return send(res, 400, rpcError(null, -32700, "Parse error"));
    }
    const batch = Array.isArray(msg) ? msg : [msg];
    const replies = (await Promise.all(batch.map((m) => this.dispatch(m)))).filter(
      (r) => r !== null,
    );
    if (replies.length === 0) {
      res.writeHead(202).end();
      return;
    }
    send(res, 200, Array.isArray(msg) ? replies : replies[0]);
  }

  private async dispatch(m: JsonRpc): Promise<unknown> {
    const isNotification = m.id === undefined;
    const ok = (result: unknown) => (isNotification ? null : { jsonrpc: "2.0", id: m.id, result });
    switch (m.method) {
      case "initialize": {
        const requested = String(m.params?.protocolVersion ?? "");
        return ok({
          protocolVersion: SUPPORTED.includes(requested) ? requested : SUPPORTED[1],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: this.name, version: "0.0.0" },
          instructions: "Read-only tools for the repository of the change being explained.",
        });
      }
      case "notifications/initialized":
      case "notifications/cancelled":
        return null;
      case "ping":
        return ok({});
      case "tools/list":
        // all of our tools only read: Claude Code may run several in one turn
        return ok({
          tools: this.tools.describe().map((t) => ({
            ...t,
            annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
          })),
        });
      case "tools/call": {
        const name = String(m.params?.name ?? "");
        const r = await this.tools.call(name, m.params?.arguments ?? {}, this.abort.signal);
        return ok({ content: [{ type: "text", text: r.text }], isError: r.isError });
      }
      default:
        return isNotification
          ? null
          : rpcError(m.id ?? null, -32601, `Method not found: ${m.method}`);
    }
  }
}

function rpcError(id: unknown, code: number, message: string) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}
