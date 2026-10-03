// Serves the built reader (apps/web/dist) with an SPA fallback.
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize, sep } from "node:path";
import type { MiddlewareHandler } from "hono";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".wasm": "application/wasm",
  ".map": "application/json",
  ".txt": "text/plain; charset=utf-8",
};

const NOT_BUILT = `<!doctype html><meta charset="utf-8"><title>How I Met Your Change</title>
<body style="font:16px/1.5 Georgia,serif;max-width:36rem;margin:4rem auto;padding:0 1rem">
<h1>The reader isn't built yet</h1><p>Run <code>pnpm build:web</code>, then start <code>himyc</code> again.</p>`;

export function serveWeb(root: string | undefined): MiddlewareHandler {
  const base = root ? normalize(root) : undefined;
  const ready = !!base && existsSync(join(base, "index.html"));
  return async (c, next) => {
    if (c.req.method !== "GET" && c.req.method !== "HEAD") return next();
    if (c.req.path.startsWith("/api")) return next();
    if (!ready || !base) return c.html(NOT_BUILT, 200);

    let rel: string;
    try {
      rel = decodeURIComponent(c.req.path);
    } catch {
      return c.text("Bad path", 400);
    }
    const file = normalize(join(base, rel));
    const inside = file === base || file.startsWith(base.endsWith(sep) ? base : base + sep);
    if (inside && extname(file) && existsSync(file) && statSync(file).isFile()) {
      const type = TYPES[extname(file)] ?? "application/octet-stream";
      const immutable = rel.startsWith("/assets/");
      return new Response(readFileSync(file), {
        headers: {
          "content-type": type,
          "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
        },
      });
    }
    if (extname(rel) && rel.startsWith("/assets/")) return c.text("Not found", 404);
    // client-side routes (/s/:id, /s/:id/diff, …)
    return new Response(readFileSync(join(base, "index.html")), {
      headers: { "content-type": TYPES[".html"]!, "cache-control": "no-cache" },
    });
  };
}
