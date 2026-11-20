import { describe, expect, it } from "vitest";
import {
  type ChangeInventory,
  type CodeRef,
  type ContextFile,
  indexInventory,
  lineOnSide,
  resolveRef,
} from "../src";
import { tinyInventory } from "./helpers";

const ref = (over: Partial<CodeRef> & Pick<CodeRef, "span">): CodeRef => ({
  id: "R1",
  fileId: "F1",
  side: "new",
  role: "primary",
  ...over,
});

const context: ContextFile = {
  id: "X1",
  path: "src/keys.ts",
  side: "new",
  ranges: [
    { start: 1, end: 20 },
    { start: 40, end: 60 },
  ],
  via: "retrieval",
};

function renamedInventory(): ChangeInventory {
  const inv = tinyInventory();
  inv.files[0] = { ...inv.files[0]!, status: "renamed", oldPath: "src/old-pay.ts" };
  return inv;
}

const error = (r: ReturnType<typeof resolveRef>) => (r.ok ? null : r.error);

describe("resolveRef: context files", () => {
  const idx = indexInventory(tinyInventory(), [context]);

  it("resolves a range that was retrieved, with the context file's path and side", () => {
    const r = resolveRef(
      ref({ fileId: "X1", side: "old", span: { contextLines: { start: 42, end: 50 } } }),
      idx,
    );
    expect(r).toEqual({
      ok: true,
      value: expect.objectContaining({
        path: "src/keys.ts",
        side: "new",
        lines: [],
        startLine: 42,
        endLine: 50,
        isContext: true,
      }),
    });
  });

  it("rejects lines that were never retrieved, including a span across two ranges", () => {
    expect(
      error(resolveRef(ref({ fileId: "X1", span: { contextLines: { start: 21, end: 30 } } }), idx)),
    ).toBe("R1: lines 21-30 were not retrieved for src/keys.ts");
    expect(
      error(resolveRef(ref({ fileId: "X1", span: { contextLines: { start: 15, end: 45 } } }), idx)),
    ).toContain("were not retrieved");
  });

  it("rejects an inverted range, an unknown context file and a non-contextLines span", () => {
    expect(
      error(resolveRef(ref({ fileId: "X1", span: { contextLines: { start: 9, end: 3 } } }), idx)),
    ).toBe("R1: end before start");
    expect(
      error(resolveRef(ref({ fileId: "X9", span: { contextLines: { start: 1, end: 2 } } }), idx)),
    ).toBe("unknown context file X9");
    expect(
      error(resolveRef(ref({ fileId: "X1", span: { from: "F1.H1.L1", to: "F1.H1.L2" } }), idx)),
    ).toBe("R1: context file refs need a contextLines span");
  });
});

describe("resolveRef: changed files", () => {
  const idx = indexInventory(tinyInventory());

  it("rejects an unknown file", () => {
    expect(error(resolveRef(ref({ fileId: "F9", span: { unitId: "U1" } }), idx))).toBe(
      "R1: unknown file F9",
    );
  });

  it("rejects an unknown unit and a unit from another file", () => {
    expect(error(resolveRef(ref({ span: { unitId: "U9" } }), idx))).toBe("R1: unknown unit U9");
    expect(error(resolveRef(ref({ span: { unitId: "U2" } }), idx))).toBe(
      "R1: unit U2 is not in F1",
    );
  });

  it("rejects contextLines spans on changed files", () => {
    expect(error(resolveRef(ref({ span: { contextLines: { start: 1, end: 2 } } }), idx))).toBe(
      "R1: contextLines spans are only valid for X files",
    );
  });

  it("names the missing end of a span", () => {
    expect(error(resolveRef(ref({ span: { from: "F1.H1.L1", to: "F1.H1.L99" } }), idx))).toBe(
      "R1: line F1.H1.L99 is not in F1",
    );
  });

  it("rejects a line id from another file even when it exists", () => {
    expect(error(resolveRef(ref({ span: { from: "F2.H1.L1", to: "F2.H1.L2" } }), idx))).toBe(
      "R1: line F2.H1.L1 is not in F1",
    );
  });

  it("rejects a span that ends before it starts", () => {
    expect(error(resolveRef(ref({ span: { from: "F1.H1.L4", to: "F1.H1.L2" } }), idx))).toBe(
      "R1: span ends (F1.H1.L2) before it starts (F1.H1.L4)",
    );
  });

  it("rejects a span with no lines on the ref's side", () => {
    // L3 and L4 are additions: nothing exists on the old side
    expect(
      error(resolveRef(ref({ side: "old", span: { from: "F1.H1.L3", to: "F1.H1.L4" } }), idx)),
    ).toBe("R1: span has no lines on the old side");
  });

  it("numbers lines on the ref's side, skipping lines the side doesn't have", () => {
    const r = resolveRef(ref({ side: "old", span: { from: "F1.H1.L2", to: "F1.H1.L5" } }), idx);
    expect(r.ok && [r.value.startLine, r.value.endLine]).toEqual([2, 3]);
    expect(r.ok && r.value.lines.map((l) => l.id)).toEqual([
      "F1.H1.L2",
      "F1.H1.L3",
      "F1.H1.L4",
      "F1.H1.L5",
    ]);
  });

  it("includes the context between a unit's first and last changed line", () => {
    const inv = tinyInventory();
    inv.units[0]!.lineIds = ["F1.H1.L2", "F1.H1.L5"];
    const r = resolveRef(ref({ span: { unitId: "U1" } }), indexInventory(inv));
    expect(r.ok && r.value.lines.map((l) => l.id)).toEqual([
      "F1.H1.L2",
      "F1.H1.L3",
      "F1.H1.L4",
      "F1.H1.L5",
    ]);
  });

  it("uses the old path of a renamed file on the old side", () => {
    const idxR = indexInventory(renamedInventory());
    const span = { from: "F1.H1.L1", to: "F1.H1.L5" };
    const old = resolveRef(ref({ side: "old", span }), idxR);
    const now = resolveRef(ref({ side: "new", span }), idxR);
    expect(old.ok && old.value.path).toBe("src/old-pay.ts");
    expect(now.ok && now.value.path).toBe("src/pay.ts");
  });

  it("passes emphasis through when every emphasized line is inside the span", () => {
    const r = resolveRef(
      ref({ span: { from: "F1.H1.L1", to: "F1.H1.L5" }, emphasis: ["F1.H1.L3", "F1.H1.L4"] }),
      idx,
    );
    expect(r.ok && r.value.emphasisLineIds).toEqual(["F1.H1.L3", "F1.H1.L4"]);
  });
});

describe("lineOnSide", () => {
  it("puts context on both sides, deletions on old and additions on new", () => {
    const at = (kind: "add" | "del" | "context") => ({ id: "x", kind, text: "" }) as never;
    expect([lineOnSide(at("context"), "old"), lineOnSide(at("context"), "new")]).toEqual([
      true,
      true,
    ]);
    expect([lineOnSide(at("del"), "old"), lineOnSide(at("del"), "new")]).toEqual([true, false]);
    expect([lineOnSide(at("add"), "old"), lineOnSide(at("add"), "new")]).toEqual([false, true]);
  });
});
