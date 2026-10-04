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

// ── synthetic steps: real-world shapes the reference stories don't have ─────

interface SynthLine {
  kind: "add" | "del" | "context";
  text: string;
}
interface SynthHunk {
  oldStart: number;
  newStart: number;
  /** After the @@ … @@ (git's function context). */
  context?: string;
  lines: SynthLine[];
  /** The change's one-line summary (story.classification). */
  summary: string;
}
interface SynthFile {
  path: string;
  language: string;
  status: "added" | "modified" | "deleted";
  hunks: SynthHunk[];
}

/** The id of the step `withStep` adds. */
export const SYNTH_STEP = "c-C9";

/**
 * Adds one concept step (C9, told first) that shows `files` to a story, as
 * the engine would write it: one change unit per hunk with its summary, and
 * the model's notes at `annotations` (`[file, hunk, line]`, 0-based).
 */
function withStep(
  raw: { story: Json; bundle: Json },
  step: {
    title: string;
    thesis: string;
    why: string;
    files: SynthFile[];
    annotations: { at: [number, number, number]; text: string }[];
  },
) {
  const inv = raw.bundle.inventory;
  const s = raw.story;
  let fileNo = 20;
  let unitNo = 20;
  const unitIds: string[] = [];
  const lineId = (f: number, h: number, l: number) => `F${20 + f}.H${h + 1}.L${l + 1}`;
  for (const file of step.files) {
    const fid = `F${fileNo++}`;
    let additions = 0;
    let deletions = 0;
    file.hunks.forEach((h, hi) => {
      const hid = `${fid}.H${hi + 1}`;
      let o = h.oldStart;
      let n = h.newStart;
      const lines = h.lines.map((l, li) => ({
        id: `${hid}.L${li + 1}`,
        kind: l.kind,
        text: l.text,
        ...(l.kind !== "add" ? { oldNo: o++ } : {}),
        ...(l.kind !== "del" ? { newNo: n++ } : {}),
      }));
      const oldLines = lines.filter((l) => l.kind !== "add").length;
      const newLines = lines.filter((l) => l.kind !== "del").length;
      const adds = lines.filter((l) => l.kind === "add").length;
      const dels = lines.filter((l) => l.kind === "del").length;
      additions += adds;
      deletions += dels;
      inv.hunks.push({
        id: hid,
        fileId: fid,
        header: `@@ -${oldLines ? h.oldStart : 0},${oldLines} +${newLines ? h.newStart : 0},${newLines} @@${h.context ? ` ${h.context}` : ""}`,
        oldStart: oldLines ? h.oldStart : 0,
        oldLines,
        newStart: newLines ? h.newStart : 0,
        newLines,
        lines,
      });
      const uid = `U${unitNo++}`;
      unitIds.push(uid);
      inv.units.push({
        id: uid,
        fileId: fid,
        hunkIds: [hid],
        lineIds: lines.filter((l) => l.kind !== "context").map((l) => l.id),
        signals: [],
        stats: { additions: adds, deletions: dels },
      });
      s.classification[uid] = {
        tier: "meaningful",
        confidence: 0.9,
        category: "business-logic",
        summary: h.summary,
      };
      raw.bundle.unitToConcept[uid] = { conceptId: "C9", tier: "meaningful" };
    });
    inv.files.push({
      id: fid,
      path: file.path,
      status: file.status,
      isBinary: false,
      additions,
      deletions,
      signals: [],
      language: file.language,
    });
    inv.stats.additions += additions;
    inv.stats.deletions += deletions;
  }
  inv.stats.files = inv.files.length;
  const template = s.concepts.find((c: Json) => c.id === "C3");
  s.concepts.push({
    ...template,
    id: "C9",
    kicker: "The core change",
    title: step.title,
    thesis: step.thesis,
    why: step.why,
    body: [],
    refs: [],
    claims: [],
    relations: [],
    unitIds,
    supportingUnitIds: [],
    suggestedQuestions: [],
    presentation: {
      layout: "code-stage",
      dimUnrelated: false,
      annotations: step.annotations.map((a) => ({ at: lineId(...a.at), text: a.text })),
    },
    bridge: { learned: "Every service now decides capture the same way." },
  });
  s.teachingOrder = ["C9", ...s.teachingOrder];
  s.coverage.totalUnits += unitIds.length;
  s.coverage.meaningful += unitIds.length;
  return raw;
}

const KT = "services/restaurant-service/src/main/kotlin/com/bovi/restaurant/service";
const LOYALTY = "services/loyalty-service/src/main/kotlin/com/bovi/loyalty/service";

/** A Kotlin method body the way the bovi services indent it (12–16 spaces). */
function intentHunk(step: number, oldStart: number): SynthHunk {
  const c = (text: string): SynthLine => ({ kind: "context", text });
  return {
    oldStart,
    newStart: oldStart,
    context: "class PaymentIntentService(",
    summary: `Captures the step-${step} payment at once when nobody has to accept the order`,
    lines: [
      c("            PaymentIntentCreateParams.builder()"),
      c("                .setAmount(order.totalAmount.toMinorUnits())"),
      c("                .setCurrency(order.currency.lowercase())"),
      {
        kind: "del",
        text: "                .setCaptureMethod(PaymentIntentCreateParams.CaptureMethod.MANUAL)   // D2: hold now, capture on accept",
      },
      {
        kind: "add",
        text: "                .setCaptureMethod(if (order.acceptRequired) PaymentIntentCreateParams.CaptureMethod.MANUAL else PaymentIntentCreateParams.CaptureMethod.AUTOMATIC)",
      },
      c('                .putMetadata("order_id", order.id.toString())'),
      c("                .build()"),
      c(
        `        val intent = paymentGateway.createPaymentIntent(params, idempotencyKey = "order-\${order.id}-step-${step}")`,
      ),
      { kind: "del", text: "        " },
      {
        kind: "del",
        text: "        return OrderResponse(order.id, intent.clientSecret, order.status)",
      },
      {
        kind: "add",
        text: "        // BOV-113: a lunch paid at the counter is captured at once and completed, with no one accepting it in the staff app.",
      },
      {
        kind: "add",
        text: "        return OrderResponse(order.id, intent.clientSecret, order.status, acceptRequired = order.acceptRequired)",
      },
      c("    }"),
    ],
  };
}

/** The 60-character identifier one of kotlinStory's notes quotes. */
export const LONG_IDENTIFIER = "CounterPaymentCaptureCoordinatorFactoryProviderImplementation";

/**
 * A step like the owner's real commit: Kotlin services indented 12–16
 * spaces with 120–160-column lines (three consecutive hunks of one file),
 * a new file, and a Dart file with short lines. One note quotes a
 * 60-character identifier in inline code. Step `c-C9`.
 */
export function kotlinStory(): { story: Json; bundle: Json } {
  const add = (text: string): SynthLine => ({ kind: "add", text });
  return withStep(fixture("retry-idempotency"), {
    title: "Capturing a counter payment at once",
    thesis: "A lunch paid at the counter is captured when it is paid, not when staff accept it.",
    why: "Nobody accepts a counter order in the staff app, so a held payment would never be captured.",
    files: [
      {
        path: `${KT}/PaymentIntentService.kt`,
        language: "kotlin",
        status: "modified",
        hunks: [intentHunk(0, 22), intentHunk(1, 40), intentHunk(2, 58)],
      },
      {
        path: `${LOYALTY}/RewardReservationCoordinator.kt`,
        language: "kotlin",
        status: "added",
        hunks: [
          {
            oldStart: 0,
            newStart: 1,
            summary: "Adds RewardReservationCoordinator, which reserves rewards for counter orders",
            lines: [
              add("package com.bovi.loyalty.service"),
              add(""),
              add("import com.bovi.loyalty.domain.RewardReservation"),
              add("import com.bovi.loyalty.repository.RewardReservationRepository"),
              add(""),
              add("class RewardReservationCoordinator("),
              add("    private val reservations: RewardReservationRepository,"),
              add("    private val clock: java.time.Clock,"),
              add(") {"),
              add("    fun reserveForCounterOrder(order: CounterOrder): RewardReservation? {"),
              add("        if (order.rewardIds.isEmpty()) return null"),
              add(
                "                return reservations.save(RewardReservation(orderId = order.id, rewardIds = order.rewardIds, reservedAt = clock.instant(), expiresAt = clock.instant().plusSeconds(900)))",
              ),
              add("    }"),
              add("}"),
            ],
          },
        ],
      },
      {
        path: "apps/consumer-mobile/lib/features/lunch/presentation/order/lunch_order_flow.dart",
        language: "dart",
        status: "modified",
        hunks: [
          {
            oldStart: 4,
            newStart: 4,
            summary: "Waits for the router before showing the order status",
            lines: [
              { kind: "context", text: "  Future<void> orderLunch(BuildContext context) async {" },
              { kind: "context", text: "    final l10n = AppLocalizations.of(context);" },
              { kind: "del", text: "    router.push(RouteNames.orderStatusPath);" },
              {
                kind: "add",
                text: "    // The router outlives this widget.",
              },
              { kind: "add", text: "    await router.push(RouteNames.orderStatusPath);" },
              { kind: "context", text: "  }" },
            ],
          },
        ],
      },
    ],
    // the model walks the three hunks in order, so they stay together
    annotations: [
      {
        at: [0, 0, 4],
        text: `Counter orders skip manual capture, so \`${LONG_IDENTIFIER}\` is no longer needed here.`,
      },
      { at: [0, 1, 10], text: "The comment names the ticket, so the next reader finds why." },
      { at: [0, 2, 11], text: "The response tells the app whether anyone still has to accept." },
      {
        at: [1, 0, 11],
        text: "The reservation expires after fifteen minutes, the same window as a held payment.",
      },
    ],
  });
}

const BIG_DIRS = [
  "services/restaurant-service/src/main/kotlin/com/bovi/restaurant/service",
  "services/loyalty-service/src/main/kotlin/com/bovi/loyalty/service",
  "services/deals-service/src/main/kotlin/com/bovi/deals/service",
];
const BIG_NAMES = [
  "OrderService.kt",
  "OrderService.kt", // the same name in another service: labels need the folder
  "LunchMenuService.kt",
  "PaymentIntentService.kt",
  "StampCardService.kt",
  "RewardReservationService.kt",
  "CounterProofService.kt",
  "OrderPricingService.kt",
  "OrderStatusService.kt",
  "OrderAcceptanceService.kt",
  "DealRedemptionService.kt",
  "VoucherService.kt",
  "MenuAvailabilityService.kt",
  "KitchenTicketService.kt",
  "TableService.kt",
  "ReceiptService.kt",
];

/**
 * One step with `blocks` diff blocks (≥ 250 by default) over 14 Kotlin
 * files: the first three have 6 consecutive hunks each, the rest share the
 * remainder. Every block has a note (the first five are the model's, the
 * rest summaries), so the step has as many notes as blocks. Step `c-C9`.
 */
export function bigStory(blocks = 250, fileCount = 14): { story: Json; bundle: Json } {
  const counts = [6, 6, 6];
  const rest = blocks - 18;
  const others = fileCount - 3;
  for (let i = 0; i < others; i++)
    counts.push(Math.floor(rest / others) + (i < rest % others ? 1 : 0));
  const files: SynthFile[] = counts.map((count, f) => {
    const name = BIG_NAMES[f % BIG_NAMES.length]!;
    const path = `${BIG_DIRS[f % BIG_DIRS.length]}/${name}`;
    return {
      path,
      language: "kotlin",
      status: "modified",
      hunks: Array.from({ length: count }, (_, h) => {
        const at = 12 + h * 40;
        return {
          oldStart: at,
          newStart: at + h,
          context: `fun step${h}(order: Order): OrderResponse {`,
          summary: `${name.replace(".kt", "")} step ${h + 1}: completes counter orders at once`,
          lines: [
            {
              kind: "context",
              text: `        val order = orders.findById(orderId${h}) ?: return null`,
            },
            { kind: "context", text: "        val now = clock.instant()" },
            {
              kind: "del",
              text: `        order.status = if (order.acceptRequired) OrderStatus.PENDING else OrderStatus.PENDING // step ${h}`,
            },
            {
              kind: "add",
              text: `        order.status = if (order.acceptRequired) OrderStatus.PENDING else OrderStatus.COMPLETED // step ${h}`,
            },
            {
              kind: "add",
              text: "        order.completedAt = if (order.acceptRequired) null else now",
            },
            { kind: "context", text: "        orders.save(order)" },
            { kind: "context", text: "        return OrderResponse(order.id, order.status)" },
          ],
        } satisfies SynthHunk;
      }),
    };
  });
  return withStep(fixture("retry-idempotency"), {
    title: "Completing counter orders everywhere",
    thesis: "Every service completes a counter order the moment it is paid.",
    why: "The staff app never sees counter orders, so nothing else would complete them.",
    files,
    annotations: [0, 1, 2, 3, 4].map((h) => ({
      at: [0, h, 3] as [number, number, number],
      text: `Step ${h + 1}: an order nobody has to accept is completed when it is saved.`,
    })),
  });
}

/** Serves a story as the local engine would (`/s/mock`), without an engine. */
export async function serveStory(
  page: Page,
  payload: { story: Json; bundle: Json },
  opts: { answer?: string } = {},
) {
  await page.route("**/api/**", (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === "/api/stories/mock") return route.fulfill({ json: payload });
    if (path.endsWith("/questions") && req.method() === "POST" && opts.answer !== undefined) {
      const body = req.postDataJSON() as Json;
      answered.set(page, { ...body, answer: opts.answer });
      return route.fulfill({ json: { answerId: "A1", threadId: "T1" } });
    }
    if (path === "/api/answers/A1/events") {
      const q = answered.get(page) ?? {};
      const answer = {
        id: "A1",
        storyId: "mock",
        threadId: "T1",
        ...(q.stepId ? { stepId: q.stepId } : {}),
        ...(q.note ? { note: q.note } : {}),
        question: q.question ?? "",
        answer: q.answer ?? "",
        model: "sonnet",
        createdAt: "2026-10-04T12:00:00Z",
        filesRead: [],
        status: "done",
      };
      const events = [
        { type: "delta", text: q.answer ?? "" },
        { type: "done", answer },
      ];
      return route.fulfill({
        headers: { "content-type": "text/event-stream" },
        body: events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""),
      });
    }
    if (path.endsWith("/questions") || path === "/api/models" || path === "/api/providers")
      return route.fulfill({ json: [] });
    return route.fulfill({ status: 404, json: { code: "NOT_FOUND", message: "Not here" } });
  });
}
const answered = new WeakMap<Page, Json>();

export const MOCK_STORY = "/s/mock#token=e2e";

/**
 * Opens a served story at a position (`#c-C9/3`): the engine token is put
 * in this tab's session first, so the address can carry the position.
 */
export async function openMock(
  page: Page,
  payload: { story: Json; bundle: Json },
  hash = "",
  opts: { answer?: string } = {},
) {
  await page.addInitScript(() => sessionStorage.setItem("himyc-token", "e2e"));
  await serveStory(page, payload, opts);
  await page.goto(`/s/mock${hash}`);
}

/**
 * How the drawn diff blocks wrap their code: lines whose first glyph is not
 * on the line's first row (`blank`: the indentation alone on a row), and
 * lines that break between two characters of one name (`midName`, e.g.
 * 'tota|lAmount'). The hidden indentation (absolutely placed) is skipped.
 */
export function codeWrapFaults(page: Page): Promise<{ blank: string[]; midName: string[] }> {
  return page.evaluate(() => {
    const blank: string[] = [];
    const midName: string[] = [];
    const word = /[\w$]/;
    for (const line of document.querySelectorAll<HTMLElement>("figure [data-line]")) {
      const code = line.lastElementChild as HTMLElement | null;
      if (!code) continue;
      const id = line.dataset.line!;
      const nodes: Text[] = [];
      const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode())
        if (getComputedStyle(n.parentElement!).position !== "absolute") nodes.push(n as Text);
      const first = nodes.find((n) => n.data.trim());
      if (!first) continue;
      const range = document.createRange();
      const top = code.getBoundingClientRect().top;
      const lead = first.data.length - first.data.trimStart().length;
      range.setStart(first, lead);
      range.setEnd(first, lead + 1);
      const glyph = range.getClientRects()[0];
      if (glyph && glyph.top - top > 4) blank.push(id);
      // a row ends inside a name: two word characters on different rows
      const topOf = (n: Text, i: number) => {
        range.setStart(n, i);
        range.setEnd(n, i + 1);
        return range.getClientRects()[0]?.top;
      };
      let prev: { ch: string; top: number } | null = null;
      lines: for (const n of nodes) {
        if (!n.data) continue;
        range.selectNodeContents(n);
        // a node that does not wrap inside can only start a row at its first character
        const at = range.getClientRects().length > 1 ? Array.from(n.data, (_, i) => i) : [0];
        for (const i of at) {
          const t = topOf(n, i);
          if (t === undefined) continue;
          if (prev && t > prev.top + 4 && word.test(prev.ch) && word.test(n.data[i]!)) {
            midName.push(id);
            break lines;
          }
          prev = { ch: n.data[i]!, top: t };
        }
        prev = { ch: n.data.at(-1)!, top: prev?.top ?? 0 };
      }
    }
    return { blank, midName };
  });
}
