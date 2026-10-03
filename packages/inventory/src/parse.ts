/**
 * Unified diff parser for `git diff` output (Epic 05).
 *
 * Expects git's extended headers. Run git with `-c core.quotePath=false`
 * so non-ASCII paths are emitted verbatim; C-quoted paths are still decoded.
 */

export interface RawDiffLine {
  kind: "context" | "add" | "del";
  text: string;
  noNewlineAtEof?: boolean;
}

export interface RawHunk {
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  /** Text after the second "@@" (git's function-context hint), trimmed. */
  section: string;
  lines: RawDiffLine[];
}

export interface RawFileDiff {
  oldPath: string | null; // null for added files
  newPath: string | null; // null for deleted files
  status: "added" | "modified" | "deleted" | "renamed" | "copied" | "mode-changed";
  isBinary: boolean;
  similarity?: number;
  oldMode?: string;
  newMode?: string;
  hunks: RawHunk[];
}

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;

/** Decode a git C-quoted path ("a/caf\303\251.txt") or return it unchanged. */
export function unquotePath(p: string): string {
  if (!p.startsWith('"') || !p.endsWith('"')) return p;
  const body = p.slice(1, -1);
  const bytes: number[] = [];
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!;
    if (ch !== "\\") {
      bytes.push(...Buffer.from(ch, "utf8"));
      continue;
    }
    const next = body[++i]!;
    if (/[0-7]/.test(next)) {
      const oct = body.slice(i, i + 3);
      bytes.push(Number.parseInt(oct, 8));
      i += 2;
    } else {
      const map: Record<string, number> = {
        n: 10,
        t: 9,
        r: 13,
        '"': 34,
        "\\": 92,
        a: 7,
        b: 8,
        f: 12,
        v: 11,
      };
      bytes.push(map[next] ?? next.charCodeAt(0));
    }
  }
  return Buffer.from(bytes).toString("utf8");
}

function stripPrefix(p: string): string | null {
  const u = unquotePath(p.trim());
  if (u === "/dev/null") return null;
  return u.replace(/^[ab]\//, "");
}

/** Parse `diff --git a/x b/y` when both sides are unquoted and identical-length-ambiguous. */
function pathsFromGitHeader(line: string): [string | null, string | null] {
  const rest = line.slice("diff --git ".length);
  // Quoted form
  const q = /^("(?:[^"\\]|\\.)*")\s+("(?:[^"\\]|\\.)*")$/.exec(rest);
  if (q) return [stripPrefix(q[1]!), stripPrefix(q[2]!)];
  // Unquoted: "a/<p> b/<p>" — split at " b/" that makes both halves plausible
  const idx = rest.indexOf(" b/");
  if (rest.startsWith("a/") && idx > 0) return [rest.slice(2, idx), rest.slice(idx + 3)];
  return [null, null];
}

export function parseUnifiedDiff(text: string): RawFileDiff[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const files: RawFileDiff[] = [];
  let cur: RawFileDiff | null = null;
  let i = 0;

  const finish = () => {
    if (cur) files.push(cur);
    cur = null;
  };

  while (i < lines.length) {
    const line = lines[i]!;

    if (line.startsWith("diff --git ")) {
      finish();
      const [a, b] = pathsFromGitHeader(line);
      cur = { oldPath: a, newPath: b, status: "modified", isBinary: false, hunks: [] };
      i++;
      continue;
    }
    if (!cur) {
      i++;
      continue;
    }
    const file: RawFileDiff = cur;

    if (line.startsWith("new file mode ")) {
      file.status = "added";
      file.newMode = line.slice(14).trim();
      file.oldPath = null;
    } else if (line.startsWith("deleted file mode ")) {
      file.status = "deleted";
      file.oldMode = line.slice(18).trim();
      file.newPath = null;
    } else if (line.startsWith("old mode ")) {
      file.oldMode = line.slice(9).trim();
      if (file.status === "modified") file.status = "mode-changed";
    } else if (line.startsWith("new mode ")) {
      file.newMode = line.slice(9).trim();
    } else if (line.startsWith("similarity index ")) {
      file.similarity = Number.parseInt(line.slice(17), 10);
    } else if (line.startsWith("rename from ")) {
      file.status = "renamed";
      file.oldPath = unquotePath(line.slice(12));
    } else if (line.startsWith("rename to ")) {
      file.newPath = unquotePath(line.slice(10));
    } else if (line.startsWith("copy from ")) {
      file.status = "copied";
      file.oldPath = unquotePath(line.slice(10));
    } else if (line.startsWith("copy to ")) {
      file.newPath = unquotePath(line.slice(8));
    } else if (line.startsWith("Binary files ") || line === "GIT binary patch") {
      file.isBinary = true;
    } else if (line.startsWith("--- ")) {
      const p = stripPrefix(line.slice(4));
      if (file.status !== "added") file.oldPath = p ?? file.oldPath;
      if (p === null) file.oldPath = null;
    } else if (line.startsWith("+++ ")) {
      const p = stripPrefix(line.slice(4));
      if (file.status !== "deleted") file.newPath = p ?? file.newPath;
      if (p === null) file.newPath = null;
    } else if (line.startsWith("@@ ")) {
      const m = HUNK_RE.exec(line);
      if (!m) throw new Error(`Malformed hunk header: ${line}`);
      const hunk: RawHunk = {
        header: line,
        oldStart: Number(m[1]),
        oldLines: m[2] === undefined ? 1 : Number(m[2]),
        newStart: Number(m[3]),
        newLines: m[4] === undefined ? 1 : Number(m[4]),
        section: (m[5] ?? "").trim(),
        lines: [],
      };
      let oldLeft = hunk.oldLines;
      let newLeft = hunk.newLines;
      i++;
      while (i < lines.length && (oldLeft > 0 || newLeft > 0 || lines[i]!.startsWith("\\"))) {
        const l = lines[i]!;
        if (l.startsWith("\\")) {
          const last = hunk.lines[hunk.lines.length - 1];
          if (last) last.noNewlineAtEof = true;
          i++;
          continue;
        }
        const tag = l[0];
        const body = l.slice(1);
        if (tag === "+") {
          hunk.lines.push({ kind: "add", text: body });
          newLeft--;
        } else if (tag === "-") {
          hunk.lines.push({ kind: "del", text: body });
          oldLeft--;
        } else if (tag === " " || l === "") {
          // git emits an empty line (no leading space) for blank context lines in some configs
          hunk.lines.push({ kind: "context", text: body });
          oldLeft--;
          newLeft--;
        } else {
          break; // unexpected: stop this hunk
        }
        i++;
      }
      file.hunks.push(hunk);
      continue;
    }
    i++;
  }
  finish();

  for (const f of files) {
    if (f.status === "modified" && f.oldPath && f.newPath && f.oldPath !== f.newPath)
      f.status = "renamed";
  }
  return files;
}
