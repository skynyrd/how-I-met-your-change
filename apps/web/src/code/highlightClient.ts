import type { HighlightReply, HighlightRequest } from "./highlight.worker";
import type { Tok } from "./syntax";

/**
 * The reader's side of the highlight worker (D11.1). `highlightOffThread`
 * returns null when no worker can run — no `Worker` (Vitest, node) or the
 * worker failed to start or crashed — and the caller highlights on the main
 * thread instead. The offline page swaps this module for a stub
 * (vite.export.config.ts): it ships no Shiki and no worker.
 */

type Waiting = { resolve: (t: Tok[][] | null) => void; reject: (e: Error) => void };

/** undefined: not started yet; null: unavailable (highlight on the main thread). */
let worker: Worker | null | undefined;
const waiting = new Map<number, Waiting>();
let lastId = 0;

/** Raised for requests in flight when the worker dies; they are retried on the main thread. */
export class WorkerUnavailable extends Error {
  constructor(why: string) {
    super(`The highlight worker is unavailable: ${why}`);
  }
}

function fail(why: string) {
  worker?.terminate();
  worker = null;
  for (const w of waiting.values()) w.reject(new WorkerUnavailable(why));
  waiting.clear();
}

function start(): Worker | null {
  if (worker !== undefined) return worker;
  if (typeof Worker === "undefined") {
    worker = null;
    return null;
  }
  try {
    const w = new Worker(new URL("./highlight.worker.ts", import.meta.url), {
      type: "module",
      name: "himyc-highlight",
    });
    w.onmessage = (e: MessageEvent<HighlightReply>) => {
      const reply = e.data;
      const to = waiting.get(reply.id);
      if (!to) return;
      waiting.delete(reply.id);
      if ("error" in reply) to.reject(new Error(reply.error));
      else to.resolve(reply.tokens);
    };
    w.onerror = (e) => {
      e.preventDefault();
      fail(e.message || "it could not start");
    };
    w.onmessageerror = () => fail("a reply could not be read");
    worker = w;
  } catch (e) {
    worker = null;
    console.warn(new WorkerUnavailable(e instanceof Error ? e.message : String(e)).message);
  }
  return worker;
}

/**
 * Tokens for `code` in a Shiki language, from the worker; null when no
 * worker is available. `priority`: higher is answered first.
 */
export function highlightOffThread(
  code: string,
  lang: string,
  priority: number,
): Promise<Tok[][] | null> | null {
  const w = start();
  if (!w) return null;
  const id = ++lastId;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    w.postMessage({ id, code, lang, priority } satisfies HighlightRequest);
  });
}
