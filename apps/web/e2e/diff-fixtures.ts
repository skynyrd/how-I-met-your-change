import type { Locator } from "@playwright/test";
import { fixture } from "./story-fixtures";

// biome-ignore lint/suspicious/noExplicitAny: fixture JSON, adjusted freely by tests
type Json = Record<string, any>;

/**
 * Big synthetic stories for the Diff page and highlighting (Epic 11): many
 * files of Kotlin services (indented 12–16 columns, long lines), a Flutter
 * app and proto files — the shape of the owner's 255-change commits — with
 * one concept holding every change (one step of `files × hunksPerFile`
 * blocks) and a lockfile under Other changes. Serve with `serveStory`.
 */
export function syntheticStory({
  files = 117,
  hunksPerFile = 1,
}: {
  files?: number;
  hunksPerFile?: number;
} = {}): { story: Json; bundle: Json } {
  const raw = fixture("retry-idempotency");
  const fileRows: Json[] = [];
  const hunks: Json[] = [];
  const units: Json[] = [];
  const classification: Json = {};
  const unitToConcept: Json = {};
  let additions = 0;
  let deletions = 0;

  for (let f = 1; f <= files; f++) {
    const kind = KINDS[f % KINDS.length]!;
    const id = `F${f}`;
    const name = `${kind.names[f % kind.names.length]}${Math.floor(f / KINDS.length) || ""}`;
    let fileAdds = 0;
    let fileDels = 0;
    for (let h = 1; h <= hunksPerFile; h++) {
      const hunkId = `${id}.H${h}`;
      const body = kind.hunk(f, h);
      const oldStart = 20 + (h - 1) * 40;
      let oldNo = oldStart;
      let newNo = oldStart + (h - 1);
      const lines = body.map(([kindOf, text], i) => {
        const line: Json = { id: `${hunkId}.L${i + 1}`, kind: kindOf, text };
        if (kindOf !== "add") line.oldNo = oldNo++;
        if (kindOf !== "del") line.newNo = newNo++;
        return line;
      });
      const adds = lines.filter((l) => l.kind === "add").length;
      const dels = lines.filter((l) => l.kind === "del").length;
      fileAdds += adds;
      fileDels += dels;
      const oldLines = lines.length - adds;
      const newLines = lines.length - dels;
      hunks.push({
        id: hunkId,
        fileId: id,
        header: `@@ -${oldStart},${oldLines} +${oldStart + h - 1},${newLines} @@ ${kind.section}`,
        oldStart,
        oldLines,
        newStart: oldStart + h - 1,
        newLines,
        lines,
      });
      const unitId = `U${units.length + 1}`;
      units.push({
        id: unitId,
        fileId: id,
        hunkIds: [hunkId],
        lineIds: lines.filter((l) => l.kind !== "context").map((l) => l.id),
        signals: [],
        stats: { additions: adds, deletions: dels },
      });
      classification[unitId] = {
        tier: "meaningful",
        confidence: 0.8,
        category: "business-logic",
        summary: `${kind.summary} in ${name}.${kind.ext}`,
      };
      unitToConcept[unitId] = { conceptId: "C1", tier: "meaningful" };
    }
    additions += fileAdds;
    deletions += fileDels;
    fileRows.push({
      id,
      path: `${kind.dir}/${name}.${kind.ext}`,
      status: "modified",
      isBinary: false,
      additions: fileAdds,
      deletions: fileDels,
      signals: [],
      language: kind.language,
    });
  }

  // one mechanical file under Other changes (collapsed on the Diff page)
  const lockId = `F${files + 1}`;
  const lockLines = Array.from({ length: 8 }, (_, i): Json => {
    const del = i < 4;
    return {
      id: `${lockId}.H1.L${i + 1}`,
      kind: del ? "del" : "add",
      text: `    version: "${del ? "1.2" : "1.3"}.${i}"`,
      ...(del ? { oldNo: 100 + i } : { newNo: 96 + i }),
    };
  });
  fileRows.push({
    id: lockId,
    path: "apps/consumer-mobile/pubspec.lock",
    status: "modified",
    isBinary: false,
    additions: 4,
    deletions: 4,
    signals: [],
    language: "yaml",
  });
  hunks.push({
    id: `${lockId}.H1`,
    fileId: lockId,
    header: "@@ -100,4 +100,4 @@",
    oldStart: 100,
    oldLines: 4,
    newStart: 100,
    newLines: 4,
    lines: lockLines,
  });
  const lockUnit = `U${units.length + 1}`;
  units.push({
    id: lockUnit,
    fileId: lockId,
    hunkIds: [`${lockId}.H1`],
    lineIds: lockLines.map((l) => l.id),
    signals: [{ signal: "lockfile", reason: "Dependency lockfile (pubspec.lock)" }],
    stats: { additions: 4, deletions: 4 },
  });
  classification[lockUnit] = {
    tier: "other",
    confidence: 1,
    category: "lockfile",
    summary: "Updates pubspec.lock",
  };

  const meaningful = units.slice(0, -1).map((u) => u.id);
  const base = raw.story.concepts.find((c: Json) => c.id === "C3");
  const concept = {
    ...base,
    id: "C1",
    kicker: "The change",
    title: "Paying at the counter, everywhere at once",
    thesis: "Every service learns that a lunch paid at the counter skips staff acceptance.",
    body: [{ type: "prose", text: "The same small change, repeated across every service." }],
    refs: [],
    relations: [],
    claims: [],
    unitIds: meaningful,
    supportingUnitIds: [],
    presentation: {
      layout: "code-stage",
      dimUnrelated: true,
      annotations: [
        { at: "F1.H1.L4", text: "Counter payments are captured at once." },
        { at: "F2.H1.L4", text: "The app shows the proof right away." },
      ],
    },
    bridge: { learned: "Every service treats a counter payment the same way.", next: "" },
  };

  const story = {
    ...raw.story,
    id: `synthetic-${files}x${hunksPerFile}`,
    headline: `A lunch paid at the counter is captured at once, in ${files} files.`,
    meta: { ...raw.story.meta, title: `Capture counter payments at once (${files} files)` },
    problem: {
      ...raw.story.problem,
      affected: "Restaurants and their guests.",
      body: [{ type: "prose", text: "Staff had to accept orders that were already paid." }],
      claims: [],
    },
    solution: {
      ...raw.story.solution,
      body: [{ type: "prose", text: "Capture payments made at the counter immediately." }],
      claims: [],
    },
    concepts: [concept],
    teachingOrder: ["C1"],
    orderingRationale: "One idea.",
    synthesis: {
      ...raw.story.synthesis,
      summary: "Counter payments skip acceptance ({{concept:C1}}).",
      flow: {
        id: "synthesis-flow",
        kind: "flow",
        nodes: [
          { id: "app", label: "App", role: "component", status: "unchanged" },
          { id: "svc", label: "Services", role: "component", status: "changed", conceptId: "C1" },
        ],
        edges: [{ from: "app", to: "svc" }],
      },
      answers: {
        ...raw.story.synthesis.answers,
        keyPieces: [{ conceptId: "C1", oneLiner: "Counter payments" }],
      },
    },
    otherChanges: [
      {
        id: "G1",
        category: "lockfile",
        label: "1 dependency lockfile",
        reason: "Dependency lockfile (pubspec.lock)",
        unitIds: [lockUnit],
        stats: { files: 1, additions: 4, deletions: 4 },
      },
    ],
    classification,
    storyRefs: [],
    contextFiles: [],
    investigation: { enabled: false, toolCalls: 0, bytesRead: 0, findings: [] },
    coverage: {
      totalUnits: units.length,
      meaningful: meaningful.length,
      supporting: 0,
      other: 1,
      unassigned: [],
    },
    warnings: [],
  };
  const bundle = {
    ...raw.bundle,
    inventory: {
      ...raw.bundle.inventory,
      files: fileRows,
      hunks,
      units,
      stats: { files: fileRows.length, additions: additions + 4, deletions: deletions + 4 },
    },
    contextFiles: [],
    contextWindows: [],
    unitToConcept,
  };
  return { story, bundle };
}

type Line = ["add" | "del" | "context", string];

const KINDS: {
  dir: string;
  ext: string;
  language: string;
  section: string;
  summary: string;
  names: string[];
  hunk: (f: number, h: number) => Line[];
}[] = [
  {
    dir: "services/restaurant-service/src/main/kotlin/com/bovi/restaurant/service",
    ext: "kt",
    language: "kotlin",
    section: "class OrderAcceptanceService(",
    summary: "Captures counter payments at once",
    names: [
      "OrderAcceptanceService",
      "PaymentIntentService",
      "LunchMenuService",
      "StampCardService",
    ],
    hunk: (f, h) => [
      [
        "context",
        `            val order = orderRepository.findById(orderId) ?: return null // ${f}.${h}`,
      ],
      ["context", "            val restaurant = restaurantRepository.findById(order.restaurantId)"],
      ["context", ""],
      [
        "del",
        "            val params = PaymentIntentCreateParams.builder().setAmount(order.totalCents).setCurrency(order.currency).build()",
      ],
      ["del", "            return paymentIntentClient.create(params)"],
      [
        "add",
        "            val params = PaymentIntentCreateParams.builder().setAmount(order.totalCents).setCurrency(order.currency)",
      ],
      [
        "add",
        "                .setCaptureMethod(if (order.acceptRequired) PaymentIntentCreateParams.CaptureMethod.MANUAL else PaymentIntentCreateParams.CaptureMethod.AUTOMATIC)",
      ],
      [
        "add",
        '                .putMetadata("counterPaid", order.paidAtCounter.toString()).putMetadata("orderId", order.id.toString())',
      ],
      // short enough to get no break points, too long to sit beside its indent in a narrow column
      ["add", "                .setStatementDescriptor(restaurant.statementName())"],
      ["add", "                .build()"],
      [
        "add",
        "            return paymentIntentClient.create(params).also { auditLog.record(order.id, AuditEvent.PAYMENT_INTENT_CREATED) }",
      ],
      ["context", "        }"],
      ["context", ""],
    ],
  },
  {
    dir: "apps/consumer-mobile/lib/features/lunch/presentation/order",
    ext: "dart",
    language: "dart",
    section: "Future<void> orderLunch(BuildContext context) async {",
    summary: "Opens the proof of payment after paying",
    names: ["counter_proof_view", "lunch_checkout_sheet", "order_status_page"],
    hunk: (f, h) => [
      [
        "context",
        `    final result = await showLunchCheckoutSheet(context, detail: known); // ${f}.${h}`,
      ],
      ["context", "    _refreshLunchLists();"],
      ["del", "    if (!context.mounted) return;"],
      ["add", "    // The router outlives the widget that started the order (BOV-113)."],
      ["add", "    final router = GoRouter.of(context);"],
      ["context", "    switch (result) {"],
      ["context", "      case LunchCheckoutPaid(:final orderId):"],
      [
        "del",
        "        unawaited(context.push(RouteNames.orderStatusPath(orderId), extra: {'celebrate': true}));",
      ],
      [
        "add",
        "        unawaited(router.push(RouteNames.orderStatusPath(orderId), extra: {'celebrate': true, 'counterPaid': true}));",
      ],
      ["context", "    }"],
    ],
  },
  {
    dir: "protos/bovi/deals/v1",
    ext: "proto",
    language: "proto",
    section: "message DealRedemption {",
    summary: "Adds the counter-paid flag",
    names: ["deal_redemption", "order_events"],
    hunk: (f, h) => [
      ["context", `  string redemption_id = 1; // ${f}.${h}`],
      ["context", "  string order_id = 2;"],
      ["add", "  // BOV-113: the app can show the proof of payment without waiting for the staff."],
      ["add", "  bool counter_paid = 7;"],
      ["context", "}"],
    ],
  },
];

/**
 * Lines of `file` (a Diff-page section) whose code does not start on the
 * line's first row: an empty first row under the line number, as when a
 * line's first name does not fit beside its indentation. Returns their ids.
 */
export function blankFirstRows(file: Locator): Promise<string[]> {
  return file.evaluate((section) => {
    const out: string[] = [];
    for (const line of section.querySelectorAll<HTMLElement>('[id^="L-"]')) {
      const cell = line.children[4] as HTMLElement | undefined;
      if (!cell) continue;
      const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      let first: Node | null = null;
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        // the hidden indentation is not drawn
        if (getComputedStyle(n.parentElement!).position === "absolute") continue;
        if (n.textContent?.trim()) {
          first = n;
          break;
        }
      }
      if (!first) continue;
      const range = document.createRange();
      range.selectNodeContents(first);
      const glyphs = range.getClientRects()[0];
      const top = cell.getBoundingClientRect().top;
      if (glyphs && glyphs.top - top > 4) out.push(line.id);
    }
    return out;
  });
}
