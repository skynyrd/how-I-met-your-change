import type { ToolDef } from "@himyc/models";
import { type ContextFile, type ContextFileWindow, contextFileId } from "@himyc/schema";
import { z } from "zod";

/** Structural twin of @himyc/sources FileAccessor (pipeline must not depend on sources). */
export interface RepoReader {
  read(path: string, side: "old" | "new"): Promise<string | null>;
  list(side: "old" | "new", dir?: string): Promise<string[]>;
  grep(
    pattern: string,
    side: "old" | "new",
    opts?: { pathGlob?: string; maxHits?: number; fixed?: boolean },
  ): Promise<{ path: string; line: number; text: string }[]>;
}

const MAX_READ_LINES = 400;

/**
 * Unchanged files read for context (Q8). Every window a model sees gets an
 * X id so it can be cited and rendered later (Epic 03 ContextFile).
 */
export class ContextRegistry {
  private readonly files = new Map<string, ContextFile>();
  private readonly texts = new Map<string, string[]>();

  constructor(private readonly via: ContextFile["via"] = "investigation") {}

  /** Register lines [start, end] (1-based, inclusive) of a file; returns its X id. */
  register(
    path: string,
    side: "old" | "new",
    lines: string[],
    start: number,
    end: number,
    via = this.via,
  ): string {
    const key = `${side}:${path}`;
    let f = this.files.get(key);
    if (!f) {
      f = { id: contextFileId(this.files.size + 1), path, side, ranges: [], via };
      this.files.set(key, f);
      this.texts.set(key, lines);
    }
    f.ranges = mergeRanges([...f.ranges, { start, end }]);
    return f.id;
  }

  get(id: string): ContextFile | undefined {
    return [...this.files.values()].find((f) => f.id === id);
  }

  list(): ContextFile[] {
    return [...this.files.values()];
  }

  windows(): ContextFileWindow[] {
    const out: ContextFileWindow[] = [];
    for (const [key, f] of this.files) {
      const lines = this.texts.get(key) ?? [];
      for (const r of f.ranges)
        out.push({ fileId: f.id, start: r.start, lines: lines.slice(r.start - 1, r.end) });
    }
    return out;
  }

  /** Snapshot for the stage cache (a cached investigation must restore what it read). */
  export(): { file: ContextFile; lines: string[] }[] {
    return [...this.files.entries()].map(([key, file]) => ({
      file: { ...file, ranges: [...file.ranges] },
      lines: this.texts.get(key) ?? [],
    }));
  }

  import(entries: { file: ContextFile; lines: string[] }[]) {
    for (const { file, lines } of entries) {
      const key = `${file.side}:${file.path}`;
      const existing = this.files.get(key);
      if (existing) existing.ranges = mergeRanges([...existing.ranges, ...file.ranges]);
      else {
        this.files.set(key, { ...file, id: contextFileId(this.files.size + 1) });
        this.texts.set(key, lines);
      }
    }
  }

  /** Text of a registered window (for prompts that quote context). */
  slice(id: string, start: number, end: number): string[] | null {
    for (const [key, f] of this.files)
      if (f.id === id) return (this.texts.get(key) ?? []).slice(start - 1, end);
    return null;
  }
}

type Range = { start: number; end: number };

/** The parts of `r` not covered by `covered` (which is sorted and merged). */
function subtractRanges(r: Range, covered: Range[]): Range[] {
  const out: Range[] = [];
  let from = r.start;
  for (const c of covered) {
    if (c.end < from || c.start > r.end) continue;
    if (c.start > from) out.push({ start: from, end: c.start - 1 });
    from = Math.max(from, c.end + 1);
  }
  if (from <= r.end) out.push({ start: from, end: r.end });
  return out;
}

function mergeRanges(rs: Range[]) {
  const sorted = [...rs].sort((a, b) => a.start - b.start);
  const out: { start: number; end: number }[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end + 1) last.end = Math.max(last.end, r.end);
    else out.push({ ...r });
  }
  return out;
}

const Side = z.enum(["base", "head"]).describe("base = before the change, head = after the change");
const toSide = (s: "base" | "head") => (s === "base" ? "old" : "new");

/**
 * Read-only investigation tools (Epic 06 RepoTools, Q8). Backed only by git
 * objects at the change's base and head: no filesystem, shell or network.
 */
export function repoTools(reader: RepoReader, registry: ContextRegistry): ToolDef[] {
  const readFile: ToolDef = {
    name: "read_file",
    description:
      "Read lines of a file as it was before (base) or after (head) the change. Output starts with an X id you can cite, e.g. X3 lines 10-20. Lines you were already shown in this conversation are not repeated.",
    input: z.object({
      path: z.string().describe("Repository-relative path"),
      side: Side,
      startLine: z.number().int().positive().optional(),
      endLine: z.number().int().positive().optional(),
      reread: z
        .boolean()
        .optional()
        .describe("Show lines again even if you were already shown them"),
    }),
    async run(raw, _signal, session) {
      const a = raw as {
        path: string;
        side: "base" | "head";
        startLine?: number;
        endLine?: number;
        reread?: boolean;
      };
      const path = normalizePath(a.path);
      const text = await reader.read(path, toSide(a.side));
      if (text === null) return `No text file at ${path} on the ${a.side} side.`;
      const lines = text.replace(/\r\n/g, "\n").split("\n");
      if (lines[lines.length - 1] === "") lines.pop();
      const start = Math.min(Math.max(1, a.startLine ?? 1), Math.max(1, lines.length));
      const end = Math.min(
        lines.length,
        a.endLine ?? start + MAX_READ_LINES - 1,
        start + MAX_READ_LINES - 1,
      );
      if (lines.length === 0) return `${path} is empty.`;
      const id = registry.register(path, toSide(a.side), lines, start, end);
      // every later turn re-reads the whole conversation: never send the same lines twice
      const key = `read:${a.side}:${path}`;
      const seen = a.reread ? [] : ((session.get(key) as Range[] | undefined) ?? []);
      session.set(key, mergeRanges([...seen, { start, end }]));
      const fresh = subtractRanges({ start, end }, seen);
      const header = `${id} ${path} (${a.side}) lines ${start}-${end} of ${lines.length}`;
      if (!fresh.length)
        return `${header}: you were already shown all of these lines above (read again with reread: true if you need them).`;
      const width = String(end).length;
      const body = fresh
        .map((r, i) => {
          const gap =
            i === 0 && r.start > start
              ? `… lines ${start}-${r.start - 1} shown above …\n`
              : i > 0
                ? `… lines ${fresh[i - 1]!.end + 1}-${r.start - 1} shown above …\n`
                : "";
          return `${gap}${lines
            .slice(r.start - 1, r.end)
            .map((l, j) => `${String(r.start + j).padStart(width)} | ${l}`)
            .join("\n")}`;
        })
        .join("\n");
      const tail =
        fresh[fresh.length - 1]!.end < end
          ? `\n… lines ${fresh[fresh.length - 1]!.end + 1}-${end} shown above …`
          : "";
      const more =
        end < lines.length
          ? `\n… ${lines.length - end} more lines (ask for startLine ${end + 1})`
          : "";
      return `${header}\n${body}${tail}${more}`;
    },
  };

  const grep: ToolDef = {
    name: "grep",
    description:
      "Search file contents (git grep, extended regex) on one side. Returns path:line: text.",
    input: z.object({
      pattern: z.string().min(1),
      side: Side,
      pathGlob: z.string().optional().describe("Limit to paths, e.g. 'src/**/*.ts'"),
      fixedString: z.boolean().optional(),
    }),
    async run(raw) {
      const a = raw as {
        pattern: string;
        side: "base" | "head";
        pathGlob?: string;
        fixedString?: boolean;
      };
      const hits = await reader.grep(a.pattern, toSide(a.side), {
        maxHits: 50,
        ...(a.pathGlob ? { pathGlob: a.pathGlob } : {}),
        ...(a.fixedString ? { fixed: true } : {}),
      });
      if (hits.length === 0) return "No matches.";
      return `${hits.map((h) => `${h.path}:${h.line}: ${h.text.slice(0, 200)}`).join("\n")}${hits.length >= 50 ? "\n… more matches omitted; narrow the search" : ""}`;
    },
  };

  const listDir: ToolDef = {
    name: "list_dir",
    description: "List a directory's entries on one side ('' for the repository root).",
    input: z.object({ path: z.string(), side: Side }),
    async run(raw) {
      const a = raw as { path: string; side: "base" | "head" };
      const entries = await reader.list(toSide(a.side), normalizePath(a.path));
      return entries.length ? entries.slice(0, 200).join("\n") : "Empty or not a directory.";
    },
  };

  const findSymbol: ToolDef = {
    name: "find_symbol",
    description:
      "Find where a function/class/type/constant is defined, and a few places it is used.",
    input: z.object({ name: z.string().regex(/^[A-Za-z_$][\w$]*$/), side: Side }),
    async run(raw) {
      const a = raw as { name: string; side: "base" | "head" };
      const side = toSide(a.side);
      const n = a.name.replace(/\$/g, "\\$");
      const defs = await reader.grep(
        `(function|class|interface|type|enum|struct|trait|def|func|fn|const|let|var|val|module|object)\\s+\\*?${n}\\b|\\b${n}\\s*[:=]\\s*(async\\s*)?(\\(|function|\\w+\\s*=>)|func\\s+\\([^)]*\\)\\s*${n}\\b`,
        side,
        { maxHits: 10 },
      );
      const uses = await reader.grep(`\\b${n}\\b`, side, { maxHits: 30 });
      const defKeys = new Set(defs.map((d) => `${d.path}:${d.line}`));
      const usages = uses.filter((u) => !defKeys.has(`${u.path}:${u.line}`)).slice(0, 15);
      const fmt = (xs: { path: string; line: number; text: string }[]) =>
        xs.map((h) => `  ${h.path}:${h.line}: ${h.text.trim().slice(0, 160)}`).join("\n");
      return [
        defs.length ? `Definitions:\n${fmt(defs)}` : "No definition found.",
        usages.length ? `Usages:\n${fmt(usages)}` : "No other usages found.",
      ].join("\n");
    },
  };

  return [readFile, grep, listDir, findSymbol];
}

function normalizePath(p: string): string {
  const clean = p
    .replace(/\\/g, "/")
    .replace(/^\.?\//, "")
    .replace(/^\/+/, "");
  if (clean.split("/").includes("..")) throw new Error("Paths must stay inside the repository");
  return clean.replace(/\/$/, "");
}
