// A big change for the Markdown size tests: Kotlin services with deep
// indentation and long lines (like the owner's 255-change commit), every block
// with a note, spread over a few steps.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ChangeStory, DiffBundle } from "@himyc/schema";

const raw = JSON.parse(
  readFileSync(join(import.meta.dirname, "../../fixtures/data/retry-idempotency.json"), "utf8"),
) as { story: ChangeStory; bundle: DiffBundle };

const KOTLIN = [
  "            PaymentIntentCreateParams.builder()",
  "                .setAmount(order.totalAmount.toMinorUnits())",
  "                .setCurrency(order.currency.lowercase())",
  '                .putMetadata("restaurant_id", order.restaurantId.toString())',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: Kotlin string templates
  '        val intent = paymentGateway.createPaymentIntent(params, idempotencyKey = "order-${order.id}-step-3")',
  "        return OrderResponse(order.id, intent.clientSecret, order.status, order.acceptRequired)",
];

/**
 * `blocks` changed blocks in files of four blocks each, one note on each block
 * (or every `noteEvery`th), split over `steps` steps.
 */
export function bigStory(blocks: number, opts: { steps?: number; noteEvery?: number } = {}) {
  const steps = opts.steps ?? 1;
  const noteEvery = opts.noteEvery ?? 1;
  const files: DiffBundle["inventory"]["files"] = [];
  const hunks: DiffBundle["inventory"]["hunks"] = [];
  const units: DiffBundle["inventory"]["units"] = [];
  const notes: { at: string; text: string }[][] = Array.from({ length: steps }, () => []);
  const unitIds: string[][] = Array.from({ length: steps }, () => []);
  for (let b = 0; b < blocks; b++) {
    const f = Math.floor(b / 4) + 1;
    const fileId = `F${f}`;
    if (b % 4 === 0)
      files.push({
        id: fileId,
        path: `services/restaurant-service/src/main/kotlin/com/bovi/restaurant/service/order/PaymentIntentService${f}.kt`,
        status: "modified",
        language: "kotlin",
        isBinary: false,
        additions: 0,
        deletions: 0,
        signals: [],
      });
    const h = (b % 4) + 1;
    const hunkId = `${fileId}.H${h}`;
    const start = 20 * h;
    const lines: DiffBundle["inventory"]["hunks"][number]["lines"] = [];
    let oldNo = start;
    let newNo = start;
    const push = (kind: "context" | "add" | "del", text: string) => {
      lines.push({
        id: `${hunkId}.L${lines.length + 1}`,
        kind,
        ...(kind !== "add" ? { oldNo: oldNo++ } : {}),
        ...(kind !== "del" ? { newNo: newNo++ } : {}),
        text,
      });
    };
    for (const t of KOTLIN.slice(0, 4)) push("context", t);
    push(
      "del",
      "                .setCaptureMethod(PaymentIntentCreateParams.CaptureMethod.MANUAL)   // D2: hold now, capture on accept",
    );
    push(
      "add",
      "                .setCaptureMethod(if (order.acceptRequired) PaymentIntentCreateParams.CaptureMethod.MANUAL else PaymentIntentCreateParams.CaptureMethod.AUTOMATIC)",
    );
    push(
      "add",
      '                .putMetadata("capture", if (order.acceptRequired) "on-accept" else "at-counter")',
    );
    for (const t of KOTLIN.slice(4)) push("context", t);
    for (const t of KOTLIN.slice(0, 3)) push("context", t);
    hunks.push({
      id: hunkId,
      fileId,
      header: `@@ -${start},${oldNo - start} +${start},${newNo - start} @@ class PaymentIntentService${f}(`,
      oldStart: start,
      oldLines: oldNo - start,
      newStart: start,
      newLines: newNo - start,
      lines,
    });
    const file = files.at(-1)!;
    file.additions += 2;
    file.deletions += 1;
    const step = Math.floor((b * steps) / blocks);
    const unitId = `U${b + 1}`;
    units.push({
      id: unitId,
      fileId,
      hunkIds: [hunkId],
      lineIds: lines.filter((l) => l.kind !== "context").map((l) => l.id),
      signals: [],
      stats: { additions: 2, deletions: 1 },
    });
    unitIds[step]!.push(unitId);
    if (b % noteEvery === 0)
      notes[step]!.push({
        at: `${hunkId}.L6`,
        text: `In \`PaymentIntentService${f}.kt\`, a lunch paid at the counter is captured at once instead of waiting for the restaurant to accept it (block ${b + 1}).`,
      });
  }
  const template = raw.story.concepts.find((c) => c.id === "C3")!;
  const concepts = Array.from({ length: steps }, (_, i) => ({
    ...template,
    id: `C${i + 1}`,
    title: `Capturing at the counter, part ${i + 1}`,
    refs: [],
    claims: [],
    relations: [],
    body: [{ type: "prose" as const, text: "Every service captures counter payments at once." }],
    unitIds: unitIds[i]!,
    supportingUnitIds: [],
    presentation: { ...template.presentation, annotations: notes[i]! },
  }));
  const story = ChangeStory.parse({
    ...raw.story,
    id: `big-${blocks}`,
    problem: { ...raw.story.problem!, body: [], claims: [] },
    solution: {
      ...raw.story.solution!,
      body: [],
      claims: [],
      whyItWorks: "Counter payments need no acceptance.",
    },
    concepts,
    teachingOrder: concepts.map((c) => c.id),
    synthesis: {
      ...raw.story.synthesis!,
      answers: {
        ...raw.story.synthesis!.answers,
        keyPieces: concepts.map((c) => ({ conceptId: c.id, oneLiner: c.title })),
      },
    },
    storyRefs: [],
  });
  const bundle = DiffBundle.parse({
    ...raw.bundle,
    inventory: {
      version: 1,
      files,
      hunks,
      units,
      stats: {
        files: files.length,
        additions: blocks * 2,
        deletions: blocks,
      },
    },
    contextFiles: [],
    contextWindows: [],
    unitToConcept: {},
  });
  return { story, bundle };
}
