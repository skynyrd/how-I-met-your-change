import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";

// biome-ignore lint/suspicious/noExplicitAny: fixture JSON, adjusted freely by tests
type Json = Record<string, any>;

/** A reference story (packages/fixtures/data), as plain JSON to adjust per test. */
export function fixture(name: string): { story: Json; bundle: Json } {
  return JSON.parse(
    readFileSync(new URL(`../../../packages/fixtures/data/${name}.json`, import.meta.url), "utf8"),
  );
}

/**
 * The retry story, changed the way real stories look: concept C3 also shows
 * a block the model did not annotate (it gets its change's summary), and
 * its code is indented 12 columns deeper with one very long line.
 */
export function engineLikeStory(): { story: Json; bundle: Json } {
  const raw = fixture("retry-idempotency");
  const c3 = raw.story.concepts.find((c: Json) => c.id === "C3");
  c3.unitIds.push("U5");
  const hunk = raw.bundle.inventory.hunks.find((h: Json) => h.id === "F9.H1");
  for (const l of hunk.lines) l.text = l.text === "" ? "" : `            ${l.text}`;
  const long = hunk.lines.find((l: Json) => l.kind === "add" && l.text.includes("idempotencyKey"));
  long.text = `${long.text} .setCaptureMethod(PaymentIntentCreateParams.CaptureMethod.MANUAL).putMetadata("orderId", order.id)`;
  return raw;
}

/** Serves a story as the local engine would (`/s/mock`), without an engine. */
export async function serveStory(page: Page, payload: { story: Json; bundle: Json }) {
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/stories/mock") return route.fulfill({ json: payload });
    if (path.endsWith("/questions") || path === "/api/models" || path === "/api/providers")
      return route.fulfill({ json: [] });
    return route.fulfill({ status: 404, json: { code: "NOT_FOUND", message: "Not here" } });
  });
}

export const MOCK_STORY = "/s/mock#token=e2e";
