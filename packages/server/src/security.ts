// Local server hardening (Epic 13): DNS rebinding, cross-site requests, per-launch token.
import { timingSafeEqual } from "node:crypto";
import type { MiddlewareHandler } from "hono";

export interface GuardOptions {
  token: string;
  /** The port the server listens on (known only after listen). */
  port: () => number;
  /** Extra origins allowed to call the API, e.g. the Vite dev server. */
  allowedOrigins?: string[];
}

const deny = (status: 401 | 403, message: string) =>
  new Response(JSON.stringify({ code: "FORBIDDEN", message }), {
    status,
    headers: { "content-type": "application/json" },
  });

export function sameToken(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * - `Host` must name the loopback address and our port: a rebinding page on
 *   evil.example resolving to 127.0.0.1 still sends `Host: evil.example`.
 * - A browser `Origin`, when present, must be ours (no CORS allowances).
 * - Every `/api` request carries the per-launch bearer token.
 */
export function guard(opts: GuardOptions): MiddlewareHandler {
  return async (c, next) => {
    const port = opts.port();
    const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
    if (!hosts.has(c.req.header("host") ?? "")) return deny(403, "Unexpected Host header");

    const origin = c.req.header("origin");
    const origins = new Set([
      ...[...hosts].map((h) => `http://${h}`),
      ...(opts.allowedOrigins ?? []),
    ]);
    if (origin !== undefined && !origins.has(origin))
      return deny(403, "Cross-origin request refused");
    if (c.req.header("sec-fetch-site") === "cross-site")
      return deny(403, "Cross-site request refused");

    if (c.req.path.startsWith("/api/") || c.req.path === "/api") {
      const auth = c.req.header("authorization") ?? "";
      const m = /^Bearer (.+)$/.exec(auth);
      if (!m || !sameToken(m[1]!, opts.token)) return deny(401, "Missing or wrong access token");
    }
    await next();
  };
}

/** Headers for every response: no framing, no sniffing, no referrer, a tight CSP. */
export const securityHeaders: MiddlewareHandler = async (c, next) => {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "no-referrer");
  c.header("X-Frame-Options", "DENY");
  c.header("Cross-Origin-Opener-Policy", "same-origin");
  c.header("Cross-Origin-Resource-Policy", "same-origin");
  c.header(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      // Shiki's regex engine is WebAssembly
      "script-src 'self' 'wasm-unsafe-eval'",
      // React sets inline style attributes (token colors, layout)
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      "font-src 'self'",
      "connect-src 'self'",
      "worker-src 'self' blob:",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
    ].join("; "),
  );
};
