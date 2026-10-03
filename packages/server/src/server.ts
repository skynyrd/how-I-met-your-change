// Starts the engine server on 127.0.0.1 with a per-launch token (Epic 02 / 13).
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { createApp } from "./app";
import type { Engine } from "./engine";
import { JobRunner } from "./jobs";

export interface StartOptions {
  engine: Engine;
  /** 0 (default) picks a free port. */
  port?: number;
  token?: string;
  webRoot?: string;
  allowedOrigins?: string[];
}

export interface RunningServer {
  readonly port: number;
  readonly token: string;
  readonly jobs: JobRunner;
  /** `http://127.0.0.1:<port>` */
  readonly origin: string;
  /** A URL that hands the token to the reader through the fragment (never sent to a server). */
  url(path?: string): string;
  close(): Promise<void>;
}

export function newToken(): string {
  return randomBytes(24).toString("base64url");
}

export async function startServer(opts: StartOptions): Promise<RunningServer> {
  const token = opts.token ?? newToken();
  const jobs = new JobRunner(opts.engine);
  let port = 0;
  const app = createApp({
    engine: opts.engine,
    jobs,
    token,
    port: () => port,
    ...(opts.webRoot ? { webRoot: opts.webRoot } : {}),
    ...(opts.allowedOrigins ? { allowedOrigins: opts.allowedOrigins } : {}),
  });
  const server = await new Promise<ReturnType<typeof serve>>((resolve, reject) => {
    const s = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: opts.port ?? 0 }, () =>
      resolve(s),
    );
    s.once("error", reject);
  });
  port = (server.address() as AddressInfo).port;
  const origin = `http://127.0.0.1:${port}`;
  return {
    port,
    token,
    jobs,
    origin,
    url: (path = "/") => `${origin}${path}#token=${token}`,
    close: () =>
      new Promise<void>((resolve) => {
        jobs.cancelAll();
        server.close(() => resolve());
        (server as { closeAllConnections?: () => void }).closeAllConnections?.();
      }),
  };
}
