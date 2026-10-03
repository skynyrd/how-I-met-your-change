import { type BeforeAfter, type Block, type DiagramSpec, extractTokens } from "@himyc/schema";
import type { Chapter, StoryModel } from "../data/model";

/** What the sticky stage shows (Epic 09 "Scene layouts"). */
export type Frame =
  | { kind: "code"; refs: string[]; annotations?: { at: string; text: string }[]; wide?: boolean }
  | { kind: "pair"; before: string; after: string }
  | { kind: "diagram"; diagram: DiagramSpec }
  | { kind: "morph"; value: BeforeAfter; show: "before" | "after" }
  | { kind: "none" };

export interface ChapterPlan {
  chapter: Chapter;
  blocks: Block[];
  frames: Frame[];
  /** frame index for each block (same length as blocks) */
  blockFrame: number[];
  /** true when the stage takes most of the width (code-stage layout) */
  wide: boolean;
}

const refsIn = (b: Block): string[] => {
  if (b.type === "excerpt") return b.refs;
  if (b.type === "prose" || b.type === "aside")
    return extractTokens(b.text)
      .filter((t) => t.kind === "ref")
      .map((t) => t.id);
  return [];
};

const sameFrame = (a: Frame, b: Frame) => JSON.stringify(a) === JSON.stringify(b);

/** Deterministic: the same story always produces the same frames (D9.2). */
export function planChapter(model: StoryModel, chapter: Chapter): ChapterPlan {
  const s = model.story;
  const frames: Frame[] = [];
  const blockFrame: number[] = [];
  const add = (f: Frame) => {
    const i = frames.findIndex((x) => sameFrame(x, f));
    if (i >= 0) return i;
    frames.push(f);
    return frames.length - 1;
  };
  const code = (refs: string[]): Extract<Frame, { kind: "code" }> => ({
    kind: "code",
    refs: refs.filter((r) => model.resolve(r)),
  });

  let blocks: Block[] = [];
  let wide = false;

  // Default frame-per-block rule: a block's own refs/diagram, else carry the previous frame.
  const flow = (fallback: Frame | null) => {
    let current = fallback ? add(fallback) : -1;
    for (const b of blocks) {
      const refs = refsIn(b);
      if (b.type === "diagram") current = add({ kind: "diagram", diagram: b.diagram });
      else if (b.type === "before-after")
        current = add({ kind: "morph", value: b.value, show: "after" });
      else if (refs.length) current = add(code(b.type === "excerpt" ? refs : refs.slice(0, 1)));
      blockFrame.push(Math.max(0, current));
    }
  };

  switch (chapter.kind) {
    case "problem":
      blocks = s.problem?.body ?? [];
      flow(null);
      break;
    case "solution": {
      blocks = s.solution?.body ?? [];
      const ba = s.solution?.beforeAfter;
      if (ba) {
        const before = add({ kind: "morph", value: ba, show: "before" });
        const after = add({ kind: "morph", value: ba, show: "after" });
        blocks.forEach((b, i) => {
          const refs = refsIn(b);
          blockFrame.push(refs.length ? add(code(refs.slice(0, 1))) : i === 0 ? before : after);
        });
      } else flow(null);
      break;
    }
    case "concept": {
      const c = chapter.concept!;
      blocks = c.body;
      const primary = c.refs.filter((r) => r.role !== "context").map((r) => r.id);
      const ordered = c.presentation.tourOrder?.length
        ? c.presentation.tourOrder
        : c.refs.map((r) => r.id);
      switch (c.presentation.layout) {
        case "code-stage": {
          wide = true;
          const f = add({
            ...code(primary.length ? primary : ordered),
            annotations: c.presentation.annotations ?? [],
            wide: true,
          });
          for (const _ of blocks) blockFrame.push(f);
          break;
        }
        case "before-after-code": {
          const pair = model.sidePair(c);
          const f =
            pair.before && pair.after
              ? add({ kind: "pair", before: pair.before.ref.id, after: pair.after.ref.id })
              : add(code(primary));
          // a block that explicitly cites a test (or other) ref shows that ref instead
          for (const b of blocks) {
            const refs = refsIn(b).filter(
              (r) => r !== pair.before?.ref.id && r !== pair.after?.ref.id,
            );
            blockFrame.push(refs.length ? add(code(refs.slice(0, 1))) : f);
          }
          break;
        }
        case "ref-tour": {
          const tour = ordered.map((r) => add(code([r])));
          blocks.forEach((b, i) => {
            const refs = refsIn(b);
            blockFrame.push(
              refs.length ? add(code(refs.slice(0, 1))) : (tour[Math.min(i, tour.length - 1)] ?? 0),
            );
          });
          break;
        }
        default:
          flow(primary.length ? code(primary.slice(0, 1)) : null);
      }
      // annotations follow their lines into any code frame
      const ann = c.presentation.annotations ?? [];
      if (ann.length)
        for (const f of frames) if (f.kind === "code" && !f.annotations) f.annotations = ann;
      break;
    }
    case "synthesis":
      if (s.synthesis) {
        const f = add({ kind: "diagram", diagram: s.synthesis.flow });
        blocks = [{ type: "prose", text: s.synthesis.summary }];
        blockFrame.push(f);
      }
      break;
    default:
      break;
  }
  if (frames.length === 0) frames.push({ kind: "none" });
  while (blockFrame.length < blocks.length) blockFrame.push(0);
  return { chapter, blocks, frames, blockFrame, wide };
}
