import type { Tok } from "./syntax";
import { highlightCode } from "./tokenizer";

/**
 * The highlight worker (D11.1): Shiki and its Oniguruma engine run here, off
 * the reader's main thread. Requests carry a priority (newer views first);
 * the worker answers the highest priority first, oldest request first
 * within one, and yields between blocks so new requests can overtake.
 */

export type HighlightRequest = { id: number; code: string; lang: string; priority: number };
export type HighlightReply = { id: number; tokens: Tok[][] | null } | { id: number; error: string };

type Post = (reply: HighlightReply) => void;
const pending: { req: HighlightRequest; post: Post }[] = [];
let pumping = false;

/** Answers one request (exported for the tests, which run it without a worker). */
export async function answer(req: HighlightRequest): Promise<HighlightReply> {
  try {
    return { id: req.id, tokens: await highlightCode(req.code, req.lang) };
  } catch (e) {
    return { id: req.id, error: e instanceof Error ? e.message : String(e) };
  }
}

function nextRequest() {
  let best = 0;
  for (let i = 1; i < pending.length; i++) {
    const a = pending[i]!.req;
    const b = pending[best]!.req;
    if (a.priority > b.priority || (a.priority === b.priority && a.id < b.id)) best = i;
  }
  return pending.splice(best, 1)[0];
}

/** Lets queued messages in: a task boundary without setTimeout's clamping. */
const yieldToMessages = () =>
  new Promise<void>((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => resolve();
    channel.port2.postMessage(null);
  });

/** Queues a request; `post` gets its reply. */
export function enqueue(req: HighlightRequest, post: Post) {
  pending.push({ req, post });
  void pump();
}

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    let since = performance.now();
    for (let next = nextRequest(); next; next = nextRequest()) {
      next.post(await answer(next.req));
      if (performance.now() - since > 8) {
        await yieldToMessages();
        since = performance.now();
      }
    }
  } finally {
    pumping = false;
  }
}

/** The worker's global scope (the app is typed with the DOM library, not the worker one). */
type Scope = {
  onmessage: ((e: MessageEvent<HighlightRequest>) => void) | null;
  postMessage: (reply: HighlightReply) => void;
};
const WorkerScope = (globalThis as { WorkerGlobalScope?: abstract new () => unknown })
  .WorkerGlobalScope;
if (WorkerScope && globalThis instanceof WorkerScope) {
  const scope = globalThis as unknown as Scope;
  scope.onmessage = (e) => enqueue(e.data, (reply) => scope.postMessage(reply));
}
