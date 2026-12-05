// Property tests for the unified diff parser (Epic 05 "parse → re-serialize →
// identical diff"). The package has no serializer of its own, so this file
// carries a small one that writes `RawFileDiff[]` back in git's format. Two
// properties are checked on seeded random diffs, and one on real git output:
//   1. model → text → parse gives back the model exactly;
//   2. text → parse → serialize gives back the text, except the lines the
//      parser drops on purpose (`index …`).
// No fast-check: a seeded generator keeps failures reproducible (the seed is
// in the test name).
import { FixtureRepo } from "@himyc/fixtures";
import { ChangeInventory, indexInventory } from "@himyc/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildInventory, parseUnifiedDiff, type RawFileDiff, type RawHunk } from "../src";

// ── serializer (test-only) ──────────────────────────────────────────────

/** git's C-quoting, used when a path has a quote, a backslash or a control character. */
function quote(prefixed: string): string {
  if (![...prefixed].some((c) => c === '"' || c === "\\" || c < " " || c === "\x7f"))
    return prefixed;
  const map: Record<string, string> = { '"': '\\"', "\\": "\\\\", "\n": "\\n", "\t": "\\t" };
  return `"${[...prefixed]
    .map((c) => map[c] ?? (c < " " ? `\\${c.charCodeAt(0).toString(8).padStart(3, "0")}` : c))
    .join("")}"`;
}

/** git ends `---`/`+++` names that contain a space with a tab (for GNU patch). */
const tab = (path: string) => (path.includes(" ") ? "\t" : "");

function hunkHeader(h: Omit<RawHunk, "header" | "lines">): string {
  const side = (start: number, n: number) => (n === 1 ? `${start}` : `${start},${n}`);
  return `@@ -${side(h.oldStart, h.oldLines)} +${side(h.newStart, h.newLines)} @@${h.section ? ` ${h.section}` : ""}`;
}

function serialize(files: RawFileDiff[], opts: { index?: (i: number) => string } = {}) {
  const out: string[] = [];
  files.forEach((f, i) => {
    const a = f.oldPath ?? f.newPath!;
    const b = f.newPath ?? f.oldPath!;
    out.push(`diff --git ${quote(`a/${a}`)} ${quote(`b/${b}`)}`);
    if (f.status === "added") out.push(`new file mode ${f.newMode}`);
    else if (f.status === "deleted") out.push(`deleted file mode ${f.oldMode}`);
    else if (f.oldMode && f.newMode) out.push(`old mode ${f.oldMode}`, `new mode ${f.newMode}`);
    if (f.similarity !== undefined) out.push(`similarity index ${f.similarity}%`);
    if (f.status === "renamed") out.push(`rename from ${quote(a)}`, `rename to ${quote(b)}`);
    if (f.status === "copied") out.push(`copy from ${quote(a)}`, `copy to ${quote(b)}`);
    const hasIndex = f.isBinary || f.hunks.length > 0;
    if (hasIndex && opts.index) out.push(opts.index(i));
    const oldName = f.oldPath === null ? "/dev/null" : quote(`a/${f.oldPath}`);
    const newName = f.newPath === null ? "/dev/null" : quote(`b/${f.newPath}`);
    if (f.isBinary) out.push(`Binary files ${oldName} and ${newName} differ`);
    else if (f.hunks.length) {
      out.push(`--- ${oldName}${tab(f.oldPath ?? "")}`, `+++ ${newName}${tab(f.newPath ?? "")}`);
      for (const h of f.hunks) {
        out.push(h.header);
        for (const l of h.lines) {
          out.push(`${l.kind === "add" ? "+" : l.kind === "del" ? "-" : " "}${l.text}`);
          if (l.noNewlineAtEof) out.push("\\ No newline at end of file");
        }
      }
    }
  });
  return out.length ? `${out.join("\n")}\n` : "";
}

const withoutIndexLines = (text: string) =>
  text
    .split("\n")
    .filter((l) => !l.startsWith("index "))
    .join("\n");

// ── seeded generator ────────────────────────────────────────────────────

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rng = ReturnType<typeof mulberry32>;
const int = (r: Rng, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
const pick = <T>(r: Rng, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;

/** Line texts that look like diff syntax, so the parser has to count, not guess. */
const TEXTS = [
  "",
  " ",
  "    indented();",
  "--- a/fake.ts",
  "+++ b/fake.ts",
  "-- sql comment",
  "++counter;",
  "@@ -1,2 +1,2 @@ not a header",
  "diff --git a/x b/x",
  "index 0000000..1111111 100644",
  "\\ backslash first",
  "tab\tinside",
  "naïve café ✓ 日本",
  "new file mode 100644",
  "rename from x",
  "Binary files a/x and b/x differ",
  "const x = 1;",
  "return a + b;",
  "}",
] as const;

const DIRS = ["src", "src/deep/er", "dir with space", "ünïcödé", "lib"] as const;
const NAMES = ["a.ts", "b.py", "README.md", 'we"ird.txt', "back\\slash.go", "x b.txt", "z.rs"];
const SECTIONS = ["", "", "function foo() {", "class Bar:", "  def baz(self):", "fn main() {"];

function genHunks(r: Rng, kind: "modified" | "added" | "deleted"): RawHunk[] {
  const count = kind === "modified" ? int(r, 1, 3) : 1;
  const hunks: RawHunk[] = [];
  let oldAt = int(r, 1, 30);
  let newAt = oldAt + int(r, -3, 3);
  if (newAt < 1) newAt = 1;
  for (let h = 0; h < count; h++) {
    const lines: RawHunk["lines"] = [];
    const n = int(r, 1, 12);
    for (let i = 0; i < n; i++) {
      const k: "add" | "del" | "context" =
        kind === "added" ? "add" : kind === "deleted" ? "del" : pick(r, ["add", "del", "context"]);
      lines.push({ kind: k, text: pick(r, TEXTS) });
    }
    if (!lines.some((l) => l.kind !== "context")) lines.push({ kind: "add", text: "x" });
    const oldLines = lines.filter((l) => l.kind !== "add").length;
    const newLines = lines.filter((l) => l.kind !== "del").length;
    // git starts an empty side at the line before (0 for a new or deleted file)
    const oldStart = kind === "added" ? 0 : oldLines === 0 ? oldAt - 1 : oldAt;
    const newStart = kind === "deleted" ? 0 : newLines === 0 ? newAt - 1 : newAt;
    const section = kind === "modified" ? pick(r, SECTIONS) : "";
    const pos = { oldStart, oldLines, newStart, newLines, section };
    // the header keeps git's text; the parsed section is trimmed
    hunks.push({ header: hunkHeader(pos), ...pos, section: section.trim(), lines });
    const gap = int(r, 1, 20);
    oldAt += oldLines + gap;
    newAt += newLines + gap;
  }
  // the end of the file may lack a newline on either side (last hunk only)
  const last = hunks[hunks.length - 1]!.lines;
  for (const side of ["old", "new"] as const) {
    if (r() > 0.25) continue;
    const l = [...last].reverse().find((x) => x.kind !== (side === "old" ? "add" : "del"));
    if (l) l.noNewlineAtEof = true;
  }
  return hunks;
}

function genFile(r: Rng, path: string, other: string): RawFileDiff {
  switch (int(r, 0, 9)) {
    case 0:
      return {
        oldPath: null,
        newPath: path,
        status: "added",
        isBinary: false,
        newMode: pick(r, ["100644", "100755"]),
        hunks: genHunks(r, "added"),
      };
    case 1:
      return {
        oldPath: path,
        newPath: null,
        status: "deleted",
        isBinary: false,
        oldMode: "100644",
        hunks: genHunks(r, "deleted"),
      };
    case 2:
      return {
        oldPath: other,
        newPath: path,
        status: "renamed",
        isBinary: false,
        similarity: 100,
        hunks: [],
      };
    case 3:
      return {
        oldPath: other,
        newPath: path,
        status: "renamed",
        isBinary: false,
        similarity: int(r, 50, 99),
        hunks: genHunks(r, "modified"),
      };
    case 4:
      return {
        oldPath: other,
        newPath: path,
        status: "copied",
        isBinary: false,
        similarity: int(r, 50, 100),
        hunks: r() < 0.5 ? [] : genHunks(r, "modified"),
      };
    case 5:
      return {
        oldPath: path,
        newPath: path,
        status: "mode-changed",
        isBinary: false,
        oldMode: "100644",
        newMode: "100755",
        hunks: r() < 0.5 ? [] : genHunks(r, "modified"),
      };
    case 6:
      return { oldPath: path, newPath: path, status: "modified", isBinary: true, hunks: [] };
    default:
      return {
        oldPath: path,
        newPath: path,
        status: "modified",
        isBinary: false,
        hunks: genHunks(r, "modified"),
      };
  }
}

/**
 * Paths with " b/" inside are left out of the binary and mode-only cases:
 * the parser splits their `diff --git` line at the wrong place (see the
 * `it.fails` below).
 */
const ambiguous = (f: RawFileDiff) =>
  (f.isBinary || f.hunks.length === 0) &&
  f.status !== "renamed" &&
  f.status !== "copied" &&
  `${f.oldPath} ${f.newPath}`.includes(" b/");

function genDiff(seed: number): RawFileDiff[] {
  const r = mulberry32(seed);
  const used = new Set<string>();
  const files: RawFileDiff[] = [];
  const n = int(r, 1, 6);
  for (let i = 0; files.length < n && i < 50; i++) {
    const path = `${pick(r, DIRS)}/${i}-${pick(r, NAMES)}`;
    if (used.has(path)) continue;
    used.add(path);
    const f = genFile(r, path, `old/${i}-${pick(r, NAMES)}`);
    if (!ambiguous(f)) files.push(f);
  }
  return files;
}

const SEEDS = Array.from({ length: 300 }, (_, i) => 1000 + i * 7919);

// ── properties ──────────────────────────────────────────────────────────

describe("diff parser properties (seeded)", () => {
  it("generates every case the properties are meant to cover", () => {
    // so the properties below are not vacuous
    const all = SEEDS.flatMap(genDiff);
    const text = SEEDS.map((s) => serialize(genDiff(s))).join("");
    expect(new Set(all.map((f) => f.status))).toEqual(
      new Set(["added", "deleted", "renamed", "copied", "mode-changed", "modified"]),
    );
    expect(all.some((f) => f.isBinary)).toBe(true);
    expect(all.some((f) => f.hunks.length > 1)).toBe(true);
    const lines = all.flatMap((f) => f.hunks.flatMap((h) => h.lines));
    expect(lines.filter((l) => l.noNewlineAtEof).length).toBeGreaterThan(20);
    expect(all.flatMap((f) => f.hunks).some((h) => h.oldLines === 1 || h.newLines === 1)).toBe(
      true,
    );
    for (const s of ['"a/', "\t\n", "+--- a/fake.ts", "-+++ b/fake.ts", " @@ -1,2", "naïve"])
      expect(text).toContain(s);
  });

  it("model → text → parse gives back the model (300 seeds)", () => {
    for (const seed of SEEDS) {
      const model = genDiff(seed);
      expect(parseUnifiedDiff(serialize(model)), `seed ${seed}`).toEqual(model);
    }
  });

  it("text → parse → serialize gives back the text, without index lines (300 seeds)", () => {
    for (const seed of SEEDS) {
      const model = genDiff(seed);
      const text = serialize(model, {
        index: (i) => `index ${"a".repeat(40)}..${String(i).padStart(40, "0")} 100644`,
      });
      expect(serialize(parseUnifiedDiff(text)), `seed ${seed}`).toBe(withoutIndexLines(text));
    }
  });

  it("parses CRLF diffs like LF diffs", () => {
    for (const seed of SEEDS.slice(0, 50)) {
      const text = serialize(genDiff(seed));
      expect(parseUnifiedDiff(text.replace(/\n/g, "\r\n")), `seed ${seed}`).toEqual(
        parseUnifiedDiff(text),
      );
    }
  });

  it("ignores text before the first file and survives a truncated hunk", () => {
    for (const seed of SEEDS.slice(0, 50)) {
      const model = genDiff(seed);
      const text = serialize(model);
      expect(parseUnifiedDiff(`commit abc\nAuthor: A\n\n    message\n\n${text}`)).toEqual(model);
      // cut at a line near the end: earlier files are intact, nothing throws
      const lines = text.split("\n");
      const parsed = parseUnifiedDiff(lines.slice(0, Math.floor(lines.length * 0.9)).join("\n"));
      expect(parsed.slice(0, -1)).toEqual(model.slice(0, parsed.length - 1));
    }
  });

  it("inventories every generated diff consistently with the model (300 seeds)", async () => {
    for (const seed of SEEDS) {
      const model = genDiff(seed);
      const inv = await buildInventory(serialize(model));
      const where = `seed ${seed}`;
      expect(() => ChangeInventory.parse(inv), where).not.toThrow();
      expect(() => indexInventory(inv), where).not.toThrow();

      // files sorted by path, F ids in that order, one per model file
      const pathOf = (f: RawFileDiff) => f.newPath ?? f.oldPath!;
      const sorted = [...model].sort((a, b) =>
        pathOf(a) < pathOf(b) ? -1 : pathOf(a) > pathOf(b) ? 1 : 0,
      );
      expect(
        inv.files.map((f) => [f.id, f.path, f.status]),
        where,
      ).toEqual(sorted.map((m, i) => [`F${i + 1}`, pathOf(m), m.status]));

      sorted.forEach((m, fi) => {
        const file = inv.files[fi]!;
        const hunks = inv.hunks.filter((h) => h.fileId === file.id);
        expect(hunks.map((h) => h.id)).toEqual(m.hunks.map((_, hi) => `F${fi + 1}.H${hi + 1}`));
        const all = m.hunks.flatMap((h) => h.lines);
        expect(file.additions, where).toBe(all.filter((l) => l.kind === "add").length);
        expect(file.deletions, where).toBe(all.filter((l) => l.kind === "del").length);
        if (m.status === "renamed" || m.status === "copied") expect(file.oldPath).toBe(m.oldPath);

        m.hunks.forEach((mh, hi) => {
          // old/new numbering: each side counts only its own lines, from the header's start
          let oldNo = mh.oldStart;
          let newNo = mh.newStart;
          const want = mh.lines.map((l, li) => ({
            id: `F${fi + 1}.H${hi + 1}.L${li + 1}`,
            kind: l.kind,
            text: l.text,
            oldNo: l.kind === "add" ? undefined : oldNo++,
            newNo: l.kind === "del" ? undefined : newNo++,
            eof: !!l.noNewlineAtEof,
          }));
          const got = hunks[hi]!.lines.map((l) => ({
            id: l.id,
            kind: l.kind,
            text: l.text,
            oldNo: l.oldNo,
            newNo: l.newNo,
            eof: !!l.noNewlineAtEof,
          }));
          expect(got, `${where} ${hunks[hi]!.id}`).toEqual(want);
          // the last numbers match the header's counts
          if (mh.oldLines) expect(oldNo - 1).toBe(mh.oldStart + mh.oldLines - 1);
          if (mh.newLines) expect(newNo - 1).toBe(mh.newStart + mh.newLines - 1);
        });

        // coverage: every changed line is in exactly one unit of its file; hunk-less files get one unit
        const units = inv.units.filter((u) => u.fileId === file.id);
        const changed = hunks.flatMap((h) => h.lines.filter((l) => l.kind !== "context"));
        expect(
          units.flatMap((u) => u.lineIds),
          where,
        ).toEqual(changed.map((l) => l.id));
        if (hunks.length === 0) expect(units).toHaveLength(1);
        else expect(units.map((u) => u.hunkIds)).toEqual(hunks.map((h) => [h.id]));
        for (const u of units) {
          const ls = changed.filter((l) => u.lineIds.includes(l.id));
          expect(u.stats).toEqual({
            additions: ls.filter((l) => l.kind === "add").length,
            deletions: ls.filter((l) => l.kind === "del").length,
          });
        }
      });
      expect(inv.units.map((u) => u.id)).toEqual(inv.units.map((_, i) => `U${i + 1}`));
      expect(inv.stats).toEqual({
        files: model.length,
        additions: inv.files.reduce((a, f) => a + f.additions, 0),
        deletions: inv.files.reduce((a, f) => a + f.deletions, 0),
      });
    }
  });

  it.fails("splits an unquoted `diff --git` line whose path contains ' b/' (binary or mode-only file)", () => {
    // BUG (parse.ts pathsFromGitHeader): the split is at the first " b/", so
    // "x b/i.bin" comes back as oldPath "x", newPath "i.bin b/x b/i.bin" and
    // the file is then called "renamed". Files with ---/+++ lines recover;
    // binary and mode-only files have no other source for their path.
    const [f] = parseUnifiedDiff(
      "diff --git a/x b/i.bin b/x b/i.bin\nindex 1..2 100644\nBinary files a/x b/i.bin and b/x b/i.bin differ\n",
    );
    expect(f).toMatchObject({ oldPath: "x b/i.bin", newPath: "x b/i.bin", status: "modified" });
  });
});

// ── round trip on real git output ───────────────────────────────────────

/** Git refuses a `"` in a path on Windows, so the quoted-path case runs on the other systems. */
const quotedPaths = process.platform !== "win32";

describe("round trip on real git output", () => {
  let repo: FixtureRepo;
  let text: string;

  beforeAll(() => {
    repo = new FixtureRepo();
    const base = repo.commit("base", {
      "src/pay.ts": "export function pay(o) {\n  return stripe.charge(o);\n}\n",
      "src/old-name.ts": "export const a = 1;\nexport const b = 2;\nexport const c = 3;\n",
      "src/moved.ts": "line 1\nline 2\nline 3\nline 4\nline 5\nline 6\n",
      "src/gone.ts": "export const gone = true;\n",
      "script.sh": "echo hi\n",
      "tool.sh": "echo one\n",
      "dir with space/naïve.txt": "hello\n",
      ...(quotedPaths ? { 'odd/we"ird.txt': "q\n" } : {}),
      "eof.txt": "no newline",
      "assets/logo.bin": Buffer.from([0, 1, 2, 3, 255]),
      "long.ts": `${Array.from({ length: 40 }, (_, i) => `export const v${i} = ${i};`).join("\n")}\n`,
    });
    repo.rename("src/old-name.ts", "src/new-name.ts");
    repo.rename("src/moved.ts", "lib/moved.ts");
    const head = repo.commit("change", {
      "src/pay.ts":
        "export function pay(o) {\n  const key = keyFor(o);\n  return stripe.charge(o, { key });\n}\n",
      "lib/moved.ts": "line 1\nline 2\nline 3\nline 4\nline 5\nline six\n",
      "src/gone.ts": null,
      "src/added.ts": "export const added = 1;\n",
      "script.sh": { content: "echo hi\n", mode: 0o755 },
      "tool.sh": { content: "echo two\n", mode: 0o755 },
      "dir with space/naïve.txt": "hello world\n",
      ...(quotedPaths ? { 'odd/we"ird.txt': "r\n" } : {}),
      "eof.txt": "no newline, still",
      "assets/logo.bin": Buffer.from([0, 1, 2, 3, 254]),
      "long.ts": `${Array.from({ length: 40 }, (_, i) => `export const v${i} = ${i === 3 || i === 30 ? i + 1 : i};`).join("\n")}\n`,
    });
    text = repo.diff(base, head);
  });
  afterAll(() => repo.dispose());

  it("covers every header kind the parser knows", () => {
    for (const marker of [
      "new file mode",
      "deleted file mode",
      "old mode",
      "similarity index 100%",
      "rename from",
      "Binary files",
      "\\ No newline at end of file",
      ...(quotedPaths ? ['"a/odd/we\\"ird.txt"'] : []),
      "naïve.txt\t",
    ])
      expect(text).toContain(marker);
  });

  it("serializes back to git's own text, minus index lines", () => {
    expect(serialize(parseUnifiedDiff(text))).toBe(withoutIndexLines(text));
  });
});
