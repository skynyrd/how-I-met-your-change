import { ToolExecutor } from "@himyc/models";
import { describe, expect, it } from "vitest";
import { ContextRegistry, type RepoReader, repoTools } from "../src";

const files: Record<string, string> = {
  "new:src/a.ts": Array.from({ length: 500 }, (_, i) => `line ${i + 1}`).join("\n"),
  "old:src/a.ts": "old version\n",
};
const reader: RepoReader = {
  read: async (p, side) => files[`${side}:${p}`] ?? null,
  list: async (_side, dir) => (dir ? [`${dir}/a.ts`] : ["src"]),
  grep: async (pattern) =>
    pattern.includes("charge") ? [{ path: "src/a.ts", line: 3, text: "function charge() {" }] : [],
};

function setup() {
  const registry = new ContextRegistry();
  const ex = new ToolExecutor(repoTools(reader, registry), { maxCalls: 20, maxBytes: 1_000_000 });
  const call = (name: string, args: unknown) => ex.call(name, args, new AbortController().signal);
  return { registry, call };
}

describe("repo tools", () => {
  it("reads windows, assigns X ids and merges ranges", async () => {
    const { registry, call } = setup();
    const r1 = await call("read_file", {
      path: "src/a.ts",
      side: "head",
      startLine: 10,
      endLine: 12,
    });
    expect(r1.text.split("\n")[0]).toBe("X1 src/a.ts (head) lines 10-12 of 500");
    expect(r1.text).toContain("11 | line 11");
    await call("read_file", { path: "./src/a.ts", side: "head", startLine: 12, endLine: 20 });
    await call("read_file", { path: "src/a.ts", side: "base" });
    expect(registry.list().map((f) => [f.id, f.side, f.ranges])).toEqual([
      ["X1", "new", [{ start: 10, end: 20 }]],
      ["X2", "old", [{ start: 1, end: 1 }]],
    ]);
    expect(registry.windows()[0]!.lines).toHaveLength(11);
  });

  it("never sends a conversation the same lines twice", async () => {
    const { call, registry } = setup();
    const read = (startLine: number, endLine: number, reread?: boolean) =>
      call("read_file", {
        path: "src/a.ts",
        side: "head",
        startLine,
        endLine,
        ...(reread ? { reread } : {}),
      }).then((r) => r.text);
    await read(10, 20);
    // overlapping: only the new lines, with a pointer to the rest
    const more = await read(15, 25);
    expect(more).toContain("lines 15-25 of 500");
    expect(more).toContain("… lines 15-20 shown above …");
    expect(more).toContain("21 | line 21");
    expect(more).not.toContain("15 | line 15");
    // a gap in the middle is the only thing sent
    await read(40, 50);
    const across = await read(18, 45);
    expect(across).toContain("26 | line 26");
    expect(across).toContain("39 | line 39");
    expect(across).not.toContain("25 | line 25");
    expect(across).not.toContain("40 | line 40");
    expect(across).toContain("39 | line 39\n… lines 40-45 shown above …");
    // all of it seen: nothing but the X id, and a way to ask again
    const again = await read(12, 18);
    expect(again).toBe(
      "X1 src/a.ts (head) lines 12-18 of 500: you were already shown all of these lines above (read again with reread: true if you need them).",
    );
    expect(await read(12, 13, true)).toContain("12 | line 12");
    // the X id still covers every range read
    expect(registry.list()[0]!.ranges).toEqual([{ start: 10, end: 50 }]);
    // a new conversation (another Claude Code call) starts with nothing shown
    const fresh = setup();
    const r = await fresh.call("read_file", {
      path: "src/a.ts",
      side: "head",
      startLine: 12,
      endLine: 13,
    });
    expect(r.text).toContain("12 | line 12");
  });

  it("caps long reads and tells the model how to continue", async () => {
    const { call } = setup();
    const r = await call("read_file", { path: "src/a.ts", side: "head" });
    expect(r.text).toContain("lines 1-400 of 500");
    expect(r.text).toContain("ask for startLine 401");
  });

  it("rejects paths outside the repository", async () => {
    const { call } = setup();
    const r = await call("read_file", { path: "../../etc/passwd", side: "head" });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("inside the repository");
  });

  it("greps, lists and finds symbols", async () => {
    const { call } = setup();
    expect((await call("grep", { pattern: "charge", side: "head" })).text).toBe(
      "src/a.ts:3: function charge() {",
    );
    expect((await call("list_dir", { path: "src", side: "head" })).text).toBe("src/a.ts");
    expect((await call("find_symbol", { name: "charge", side: "head" })).text).toContain(
      "Definitions:",
    );
    expect((await call("find_symbol", { name: "rm -rf", side: "head" })).isError).toBe(true);
  });

  it("round-trips through a cache snapshot", async () => {
    const { registry, call } = setup();
    await call("read_file", { path: "src/a.ts", side: "head", startLine: 1, endLine: 5 });
    const copy = new ContextRegistry();
    copy.import(registry.export());
    expect(copy.windows()).toEqual(registry.windows());
  });
});
