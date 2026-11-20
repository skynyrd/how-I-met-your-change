// Golden tests (Epic 05): fixture diffs → the inventory they must produce.
//
// The `.diff` files in `golden/` are real `git diff` output, saved once, so
// these tests don't depend on the local git version:
//   - retry-idempotency / pagination-fix: the Epic 03 reference stories
//     (`@himyc/fixtures`), checked against the inventories committed there;
//   - mechanical-mix: every file status and mechanical signal at once.
// The inventory is pure data from the diff text (no paths, times or SHAs), so
// the snapshots are byte-stable. They are JSON, named `.snap` so the
// formatter leaves vitest's output alone. After an intended inventory change,
// review and update them with `vitest run -u`.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type ChangeInventory, ChangeInventory as InventorySchema } from "@himyc/schema";
import { describe, expect, it } from "vitest";
import { buildInventory, relevantSize } from "../src";

const dir = join(import.meta.dirname, "golden");
const diffs = readdirSync(dir)
  .filter((f) => f.endsWith(".diff"))
  .map((f) => f.slice(0, -".diff".length))
  .sort();
const read = (name: string) => readFileSync(join(dir, `${name}.diff`), "utf8");

/** One line per unit, for reviewing a snapshot change at a glance. */
function summary(inv: ChangeInventory): string {
  const files = new Map(inv.files.map((f) => [f.id, f]));
  const lines = inv.files.map(
    (f) =>
      `${f.id} ${f.status}${f.isBinary ? " binary" : ""} ${f.oldPath ? `${f.oldPath} → ` : ""}${f.path}` +
      ` (+${f.additions} -${f.deletions})${f.language ? ` ${f.language}` : ""}`,
  );
  lines.push("");
  for (const u of inv.units) {
    const f = files.get(u.fileId)!;
    const signals = u.signals.map((s) => s.signal).join(", ");
    lines.push(
      `${u.id} ${f.path} ${u.hunkIds.join(",") || "(file)"} +${u.stats.additions} -${u.stats.deletions}` +
        `${u.symbol ? ` · ${u.symbol.name}` : ""}${signals ? ` [${signals}]` : ""}${u.clusterId ? ` ${u.clusterId}` : ""}`,
    );
  }
  const rel = relevantSize(inv);
  lines.push("", `story-relevant: ${rel.units} units, ${rel.lines} lines`);
  return `${lines.join("\n")}\n`;
}

describe("golden inventories", () => {
  it("has the fixture diffs", () => {
    expect(diffs).toEqual(["mechanical-mix", "pagination-fix", "retry-idempotency"]);
  });

  it.each(diffs)("%s matches its inventory snapshot", async (name) => {
    const inv = await buildInventory(read(name));
    expect(() => InventorySchema.parse(inv)).not.toThrow();
    await expect(`${JSON.stringify(inv, null, 2)}\n`).toMatchFileSnapshot(
      `golden/${name}.inventory.snap`,
    );
    await expect(summary(inv)).toMatchFileSnapshot(`golden/${name}.units.txt`);
  });

  it.each(diffs)("%s is byte-identical across builds and line endings", async (name) => {
    const text = read(name);
    const a = JSON.stringify(await buildInventory(text));
    expect(JSON.stringify(await buildInventory(text))).toBe(a);
    expect(JSON.stringify(await buildInventory(text.replace(/\n/g, "\r\n")))).toBe(a);
  });

  it.each(["retry-idempotency", "pagination-fix"])(
    "%s equals the inventory committed with the fixture story",
    async (name) => {
      const committed = JSON.parse(
        readFileSync(
          join(import.meta.dirname, "..", "..", "fixtures", "data", `${name}.json`),
          "utf8",
        ),
      );
      expect(JSON.parse(JSON.stringify(await buildInventory(read(name))))).toEqual(
        committed.bundle.inventory,
      );
    },
  );

  it("mechanical-mix sets every file signal it was built for", async () => {
    const inv = await buildInventory(read("mechanical-mix"));
    const signals = new Set(inv.units.flatMap((u) => u.signals.map((s) => s.signal)));
    expect([...signals].sort()).toEqual(
      [
        "binary",
        "comment-only",
        "config-file",
        "dependency-version",
        "docs-file",
        "generated",
        "import-only",
        "lockfile",
        "minified",
        "moved-code",
        "rename-only",
        "repetitive-pattern",
        "snapshot",
        "test-file",
        "vendored",
        "whitespace-only",
      ].sort(),
    );
    expect(new Set(inv.files.map((f) => f.status))).toEqual(
      new Set(["added", "deleted", "renamed", "modified", "mode-changed"]),
    );
  });
});
