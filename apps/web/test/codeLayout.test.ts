import type { StageRecord } from "@himyc/schema";
import { describe, expect, it } from "vitest";
import {
  breakOffsets,
  commonIndent,
  dedent,
  indentWidth,
  stripIndent,
  TAB_SIZE,
} from "../src/story/codeLayout";
import { modelsLine } from "../src/story/provenance";

describe("dedent", () => {
  it("strips the indentation all non-blank lines share, keeping the rest", () => {
    const { lines, removed } = dedent([
      "            val params = PaymentIntentCreateParams.builder()",
      "                .setAmount(order.totalCents)",
      "",
      "      ",
      "            return PaymentIntent.create(params)",
    ]);
    expect(removed).toBe(12);
    expect(lines).toEqual([
      "val params = PaymentIntentCreateParams.builder()",
      "    .setAmount(order.totalCents)",
      "",
      "",
      "return PaymentIntent.create(params)",
    ]);
  });

  it("counts a tab as tab-size columns, and mixed tabs and spaces line up", () => {
    expect(indentWidth("\tx")).toBe(TAB_SIZE);
    expect(indentWidth(" \tx", 4)).toBe(4); // a tab runs to the next stop
    expect(commonIndent(["\t\tfoo()", "\t  bar()"], 2)).toBe(4);
    expect(stripIndent("\t\t  baz()", 2, 2)).toBe("    baz()");
    const { lines } = dedent(["\t\tif (x) {", "\t\t\treturn", "\t\t}"]);
    expect(lines).toEqual(["if (x) {", "  return", "}"]);
  });

  it("leaves unindented code and empty blocks alone", () => {
    expect(dedent(["a", "  b"]).removed).toBe(0);
    expect(dedent([]).removed).toBe(0);
    expect(dedent(["", "  "]).lines).toEqual(["", "  "]);
  });
});

describe("breakOffsets", () => {
  const pieces = (text: string) => {
    const at = [0, ...breakOffsets(text), text.length];
    return at.slice(1).map((end, i) => text.slice(at[i], end));
  };

  it("offers member accesses and opened brackets before splitting a name", () => {
    expect(pieces(".setCaptureMethod(PaymentIntentCreateParams.CaptureMethod.MANUAL)")).toEqual([
      ".setCaptureMethod(",
      "PaymentIntentCreateParams",
      ".CaptureMethod",
      ".MANUAL)",
    ]);
  });

  it("breaks after commas and slashes, never inside the indentation or before a closer", () => {
    expect(pieces("    f(a,b)")).toEqual(["    f(", "a,", "b)"]);
    expect(pieces("import '../payments/payment_sheet.dart';")).toEqual([
      "import '../",
      "payments/",
      "payment_sheet",
      ".dart';",
    ]);
    expect(breakOffsets("x?.y::z")).toEqual([1, 4]);
  });

  it("leaves spaces to the browser", () => {
    expect(breakOffsets("a = b + c")).toEqual([]);
  });
});

describe("modelsLine", () => {
  const stage = (name: string, model: string, extra: Partial<StageRecord> = {}): StageRecord => ({
    name,
    runner: "claude-code-cli",
    model,
    durationMs: 1,
    cached: false,
    ...extra,
  });

  it("names the writing and sorting models with versions and effort", () => {
    expect(
      modelsLine([
        stage("triage:1", "haiku", { servedModel: "claude-haiku-4-5-20251001" }),
        stage("structure", "opus", { servedModel: "claude-opus-5-5", effort: "xhigh" }),
        stage("present:C1", "opus", { servedModel: "claude-opus-5-5", effort: "xhigh" }),
      ]),
    ).toBe("Written by Opus 5.5 (xhigh) · sorted by Haiku 4.5");
  });

  it("names a model once, at the chosen effort, when narrow calls ran capped", () => {
    expect(
      modelsLine([
        stage("present:C1", "opus", { servedModel: "claude-opus-5-5", effort: "xhigh" }),
        stage("present:C1:notes", "opus", { servedModel: "claude-opus-5-5", effort: "high" }),
        stage("synthesis", "opus", { servedModel: "claude-opus-5-5", effort: "high" }),
        stage("assemble:shorten", "opus", { servedModel: "claude-opus-5-5", effort: "low" }),
      ]),
    ).toBe("Written by Opus 5.5 (xhigh)");
  });

  it("falls back to the requested name, and lists different models", () => {
    expect(modelsLine([stage("narrative", "opus"), stage("synthesis", "claude-sonnet-5-5")])).toBe(
      "Written by Opus and Sonnet 5.5",
    );
    expect(modelsLine([stage("hand-written", "-", { runner: "human" })])).toBe("");
  });
});
