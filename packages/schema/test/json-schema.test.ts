import { describe, expect, it } from "vitest";
import { z } from "zod";
import { portabilityIssues, toJsonSchema, toPortableJsonSchema } from "../src";

describe("toJsonSchema", () => {
  it("drops $schema and inlines reused schemas instead of using $defs/$ref", () => {
    const Point = z.object({ x: z.number(), y: z.number() });
    const js = toJsonSchema(z.object({ from: Point, to: Point }));
    expect(js).not.toHaveProperty("$schema");
    expect(JSON.stringify(js)).not.toMatch(/\$ref|\$defs/);
    expect(js).toMatchObject({
      type: "object",
      properties: { from: { type: "object" }, to: { type: "object" } },
    });
  });
});

describe("portabilityIssues", () => {
  it("allows a nullable value", () => {
    expect(portabilityIssues(toJsonSchema(z.object({ a: z.string().nullable() })))).toEqual([]);
    expect(portabilityIssues({ type: ["string", "null"] })).toEqual([]);
  });

  it("flags a union that is not just `X | null`", () => {
    const either = z.union([z.object({ x: z.string() }), z.object({ y: z.number() })]);
    expect(portabilityIssues(toJsonSchema(z.object({ a: either })))).toEqual([
      "$.properties.a.anyOf (non-nullable union)",
    ]);
    expect(
      portabilityIssues({ anyOf: [{ type: "string" }, { type: "number" }, { type: "null" }] }),
    ).toEqual(["$.anyOf (non-nullable union)"]);
  });

  it("flags multi-type nodes (what Zod emits for a union of primitives)", () => {
    expect(portabilityIssues({ type: ["string", "number"] })).toEqual(["$.type (multi-type)"]);
    expect(
      portabilityIssues(toJsonSchema(z.object({ a: z.union([z.string(), z.number()]) }))),
    ).toEqual(["$.properties.a.type (multi-type)"]);
  });

  it("reports nested paths through properties, items and array members", () => {
    const js = {
      type: "object",
      properties: {
        list: { type: "array", items: { type: "string", minLength: 1 } },
        pair: { anyOf: [{ type: "string", format: "uri" }, { type: "null" }] },
      },
    };
    expect(portabilityIssues(js)).toEqual([
      "$.properties.list.items.minLength",
      "$.properties.pair.anyOf[0].format",
    ]);
  });

  it("does not mistake property names, enum values or consts for keywords", () => {
    const js = {
      type: "object",
      properties: {
        pattern: { type: "string" },
        format: { type: "string", enum: ["pattern", "format"] },
        $ref: { const: { oneOf: 1 } },
      },
      description: "a pattern of minLength",
    };
    expect(portabilityIssues(js)).toEqual([]);
  });

  it("catches the constraints Zod adds for common refinements", () => {
    const js = toJsonSchema(
      z.object({
        n: z.number().int().min(0),
        s: z.string().max(3),
        a: z.array(z.string()).min(1),
        e: z.string().email(),
      }),
    );
    const issues = portabilityIssues(js);
    expect(issues).toEqual(
      expect.arrayContaining([
        "$.properties.n.minimum",
        "$.properties.s.maxLength",
        "$.properties.a.minItems",
        "$.properties.e.format",
      ]),
    );
  });
});

describe("toPortableJsonSchema", () => {
  it("returns the schema when portable", () => {
    expect(toPortableJsonSchema(z.object({ a: z.enum(["x", "y"]) }))).toMatchObject({
      properties: { a: { enum: ["x", "y"] } },
    });
  });

  it("throws, listing every offending path", () => {
    expect(() =>
      toPortableJsonSchema(
        z.object({ a: z.string().regex(/x/), b: z.union([z.string(), z.number()]) }),
      ),
    ).toThrow(
      /Schema is not portable:\n {2}\$\.properties\.a\.pattern\n {2}\$\.properties\.b\.type \(multi-type\)/,
    );
  });
});
