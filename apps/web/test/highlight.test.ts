import { afterEach, describe, expect, it, vi } from "vitest";
import { createDelivery } from "../src/code/delivery";
import type { HighlightReply, HighlightRequest } from "../src/code/highlight.worker";
import { mergeTokens, type Tok } from "../src/code/syntax";

// the shapes the owner's repositories have: Kotlin services indented 12–16
// columns with long lines, a Flutter app and proto files
const KOTLIN = [
  "            val reservation = rewardReservationRepository.findByOrderId(order.id)",
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a Kotlin string template
  '                ?: throw IllegalStateException("No reward reservation for order ${order.id}")',
  "            if (reservation.status == ReservationStatus.CAPTURED) return reservation // already done",
  "            override suspend fun capture(orderId: OrderId, amount: Long = 0L): Reservation {",
  "                /* counter payments skip staff acceptance (BOV-113) */",
  "            }",
].join("\n");

const DART = [
  "    final result = await showLunchCheckoutSheet(context, detail: known, previous: previous);",
  "    if (!context.mounted) return;",
  "    switch (result) {",
  "      case LunchCheckoutPaid(:final orderId):",
  "        unawaited(router.push(RouteNames.orderStatusPath(orderId), extra: {'celebrate': true}));",
  "    }",
].join("\n");

const PROTO = [
  'syntax = "proto3";',
  "",
  "message DealRedemption {",
  "  // paid at the counter: no staff acceptance",
  "  bool counter_paid = 7;",
  "  repeated string stamp_ids = 8;",
  "}",
].join("\n");

const SAMPLES = [
  ["kotlin", KOTLIN],
  ["dart", DART],
  ["proto", PROTO],
] as const;

/**
 * A Worker that runs the real worker module in this process: requests and
 * replies are structured-cloned, as postMessage would.
 */
class InProcessWorker {
  static requests: HighlightRequest[] = [];
  onmessage: ((e: MessageEvent<HighlightReply>) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  constructor(
    readonly url: URL,
    readonly options: WorkerOptions,
  ) {}
  postMessage(req: HighlightRequest) {
    InProcessWorker.requests.push(req);
    void import("../src/code/highlight.worker").then(({ enqueue }) =>
      enqueue(structuredClone(req), (reply) =>
        this.onmessage?.({ data: structuredClone(reply) } as MessageEvent<HighlightReply>),
      ),
    );
  }
  terminate() {}
}

/** A Worker that cannot start (as when a policy blocks it). */
class BrokenWorker extends InProcessWorker {
  override postMessage(req: HighlightRequest) {
    InProcessWorker.requests.push(req);
    setTimeout(() => this.onerror?.({ message: "blocked", preventDefault() {} } as ErrorEvent), 0);
  }
}

/** A fresh copy of the highlighter (its worker and caches start empty). */
async function freshHighlighter(worker?: typeof InProcessWorker) {
  vi.resetModules();
  if (worker) vi.stubGlobal("Worker", worker);
  return import("../src/code/highlight");
}

afterEach(() => {
  vi.unstubAllGlobals();
  InProcessWorker.requests = [];
});

describe("highlighting in a worker", () => {
  it("gives the same tokens as the main thread for Kotlin, Dart and proto", async () => {
    expect(typeof Worker).toBe("undefined"); // node: the main-thread path
    const main = await freshHighlighter();
    const onMain = await Promise.all(SAMPLES.map(([lang, code]) => main.tokenize(code, lang)));
    expect(InProcessWorker.requests).toHaveLength(0);

    const viaWorker = await freshHighlighter(InProcessWorker);
    const offMain = await Promise.all(
      SAMPLES.map(([lang, code]) => viaWorker.tokenize(code, lang)),
    );
    expect(InProcessWorker.requests.map((r) => r.lang)).toEqual(["kotlin", "dart", "proto"]);

    expect(offMain).toEqual(onMain);
    for (const [i, [, code]] of SAMPLES.entries()) {
      const lines = onMain[i]!;
      // highlighted, line for line, text unchanged
      expect(lines.map((l) => l.map((t) => t.content).join(""))).toEqual(code.split("\n"));
      expect(lines.flat().some((t) => t.cls === "kw")).toBe(true);
    }
    // Kotlin: keywords bold, the string a string, the comment faint and italic
    const kt = onMain[0]!.flat();
    expect(kt.find((t) => t.content.includes("override"))).toMatchObject({ cls: "kw", bold: true });
    expect(kt.find((t) => t.content.includes("No reward reservation"))?.cls).toBe("str");
    expect(kt.find((t) => t.content.includes("already done"))).toMatchObject({
      cls: "faint",
      italic: true,
    });
    // proto field numbers are numbers
    expect(onMain[2]!.flat().find((t) => t.content.trim() === "7")?.cls).toBe("num");
  });

  it("asks the worker once per block, and once per unknown language", async () => {
    const hl = await freshHighlighter(InProcessWorker);
    const [a, b] = await Promise.all([hl.tokenize(DART, "dart"), hl.tokenize(DART, "dart")]);
    expect(a).toBe(b);
    expect(await hl.tokenize(DART, "dart")).toBe(a); // cached
    expect(InProcessWorker.requests).toHaveLength(1);
    expect(await hl.tokenize("whatever", "no-such-language")).toBeNull();
    expect(await hl.tokenize("whatever else", "no-such-language")).toBeNull();
    expect(await hl.tokenize("plain", "text")).toBeNull();
    expect(InProcessWorker.requests).toHaveLength(2);
  });

  it("falls back to the main thread when the worker fails", async () => {
    const main = await freshHighlighter();
    const expected = await main.tokenize(KOTLIN, "kotlin");
    const hl = await freshHighlighter(BrokenWorker);
    expect(await hl.tokenize(KOTLIN, "kotlin")).toEqual(expected);
    expect(await hl.tokenize(DART, "dart")).not.toBeNull();
    // after a failure the worker is not asked again
    expect(InProcessWorker.requests).toHaveLength(1);
  });

  it("answers the newest view first", async () => {
    const { enqueue } = await import("../src/code/highlight.worker");
    const order: number[] = [];
    const done = new Promise<void>((resolve) => {
      const post = (r: HighlightReply) => {
        order.push(r.id);
        if (order.length === 4) resolve();
      };
      enqueue({ id: 1, code: "val a = 1", lang: "kotlin", priority: 1 }, post);
      enqueue({ id: 2, code: "val b = 2", lang: "kotlin", priority: 1 }, post);
      enqueue({ id: 3, code: "val c = 3", lang: "kotlin", priority: 2 }, post);
      enqueue({ id: 4, code: "val d = 4", lang: "kotlin", priority: 2 }, post);
    });
    await done;
    // the first was under way already; then the newer view, in its own order
    expect(order).toEqual([1, 3, 4, 2]);
  });
});

describe("merging tokens", () => {
  const t = (content: string, cls: Tok["cls"], more: Partial<Tok> = {}): Tok => ({
    content,
    cls,
    ...more,
  });

  it("joins neighbours of one style and lets whitespace take a neighbour's", () => {
    expect(
      mergeTokens([
        t("            ", "fg"),
        t("private", "kw", { bold: true }),
        t(" ", "fg"),
        t("val", "kw", { bold: true }),
        t(" ", "fg"),
        t("x", "fg"),
        t("", "dim"),
        t(" ", "fg"),
        t("=", "dim"),
        t(" ", "fg"),
        t("1", "num"),
      ]),
    ).toEqual([
      t("            private val ", "kw", { bold: true }),
      t("x ", "fg"),
      t("= ", "dim"),
      t("1", "num"),
    ]);
  });

  it("keeps different styles apart and blank lines blank", () => {
    expect(mergeTokens([t("a", "fg"), t("b", "fg", { italic: true })])).toHaveLength(2);
    expect(mergeTokens([t("a", "kw", { bold: true }), t("b", "kw")])).toHaveLength(2);
    expect(mergeTokens([])).toEqual([]);
    expect(mergeTokens([t("    ", "dim")])).toEqual([t("    ", "fg")]);
  });
});

describe("delivering tokens", () => {
  it("runs about eight per frame, newest generation first, dropping views that are gone", () => {
    const frames: (() => void)[] = [];
    const deliver = createDelivery({ perFrame: 8, nextFrame: (f) => frames.push(f) });
    const ran: string[] = [];
    const add = (generation: number, name: string, alive = true) =>
      deliver({ generation, alive: () => alive, run: () => ran.push(name) });
    for (let i = 0; i < 12; i++) add(1, `old${i}`, i !== 0);
    for (let i = 0; i < 10; i++) add(2, `new${i}`);
    expect(frames).toHaveLength(1); // one frame scheduled, nothing run yet
    expect(ran).toEqual([]);
    frames.shift()!();
    expect(ran).toEqual(["new0", "new1", "new2", "new3", "new4", "new5", "new6", "new7"]);
    frames.shift()!();
    expect(ran.slice(8)).toEqual(["new8", "new9", "old1", "old2", "old3", "old4", "old5", "old6"]);
    frames.shift()!();
    expect(ran.slice(16)).toEqual(["old7", "old8", "old9", "old10", "old11"]);
    expect(frames).toHaveLength(0);
    add(3, "later");
    expect(frames).toHaveLength(1);
  });
});
