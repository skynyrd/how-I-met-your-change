import { z } from "zod";

/** Keywords outside the portable subset (Epic 03 "Portability"). */
const NON_PORTABLE = new Set([
  "pattern",
  "format",
  "oneOf",
  "allOf",
  "not",
  "if",
  "then",
  "else",
  "patternProperties",
  "$ref",
  "$defs",
  "definitions",
  "dependentSchemas",
  "minLength",
  "maxLength",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "minItems",
  "maxItems",
]);

export type JsonSchema = Record<string, unknown>;

/** Convert a Zod schema to JSON Schema (draft 2020-12), inlining everything. */
export function toJsonSchema(schema: z.ZodType): JsonSchema {
  const out = z.toJSONSchema(schema, { target: "draft-2020-12", reused: "inline", io: "output" });
  const { $schema: _ignored, ...rest } = out as JsonSchema;
  return rest;
}

/** Returns the JSON paths of every non-portable construct (empty = portable). */
export function portabilityIssues(schema: JsonSchema): string[] {
  const issues: string[] = [];
  const walk = (node: unknown, path: string) => {
    if (Array.isArray(node)) {
      for (const [i, n] of node.entries()) walk(n, `${path}[${i}]`);
      return;
    }
    if (!node || typeof node !== "object") return;
    const obj = node as Record<string, unknown>;
    for (const [k, val] of Object.entries(obj)) {
      if (k === "properties" && val && typeof val === "object") {
        for (const [prop, sub] of Object.entries(val as object))
          walk(sub, `${path}.properties.${prop}`);
        continue;
      }
      if (NON_PORTABLE.has(k)) issues.push(`${path}.${k}`);
      if (k === "anyOf") {
        // only `X | null` unions are portable
        const arr = val as JsonSchema[];
        const nonNull = arr.filter((s) => s.type !== "null");
        if (arr.length !== 2 || nonNull.length !== 1)
          issues.push(`${path}.anyOf (non-nullable union)`);
      }
      if (k === "type" && Array.isArray(val) && val.filter((t) => t !== "null").length > 1)
        issues.push(`${path}.type (multi-type)`);
      if (k !== "description" && k !== "enum" && k !== "const") walk(val, `${path}.${k}`);
    }
  };
  walk(schema, "$");
  return issues;
}

export function toPortableJsonSchema(schema: z.ZodType): JsonSchema {
  const js = toJsonSchema(schema);
  const issues = portabilityIssues(js);
  if (issues.length) throw new Error(`Schema is not portable:\n  ${issues.join("\n  ")}`);
  return js;
}
