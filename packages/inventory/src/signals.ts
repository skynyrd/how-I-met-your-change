import type { SignalNote } from "@himyc/schema";
import type { RawFileDiff } from "./parse";

const LOCKFILES = new Set([
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lock",
  "bun.lockb",
  "cargo.lock",
  "go.sum",
  "go.work.sum",
  "poetry.lock",
  "uv.lock",
  "pipfile.lock",
  "pdm.lock",
  "gemfile.lock",
  "composer.lock",
  "mix.lock",
  "pubspec.lock",
  "podfile.lock",
  "packages.lock.json",
  "gradle.lockfile",
  "flake.lock",
  "deno.lock",
  "package.resolved",
  "cartfile.resolved",
]);

const GENERATED_PATH: [RegExp, string][] = [
  [/(^|\/)(dist|build|out|target|\.next|\.nuxt)\//, "build output directory"],
  [/\.min\.(js|css|mjs)$/, "minified asset"],
  [/\.pb\.go$|_pb2(_grpc)?\.pyi?$|\.pb\.(cc|h)$|_pb\.(js|d\.ts)$/, "protobuf generated code"],
  [/\.g\.dart$|\.freezed\.dart$/, "Dart code generation output"],
  [/\.designer\.cs$|\.g\.cs$/, ".NET generated code"],
  [/(^|\/)__generated__\/|(^|\/)generated\//, "generated directory"],
  [/\.generated\.\w+$|\.gen\.\w+$/, "generated file suffix"],
  [/\.map$/, "source map"],
];

const GENERATED_MARKERS: [RegExp, string][] = [
  [/@generated\b/, "header contains @generated"],
  [/Code generated .* DO NOT EDIT\.?/, "header says 'Code generated … DO NOT EDIT'"],
  [/\bDO NOT EDIT\b/, "header says DO NOT EDIT"],
  [/auto-?generated/i, "header says auto-generated"],
];

const VENDORED =
  /(^|\/)(vendor|third_party|third-party|node_modules|bower_components|Pods|external)\//;
const SNAPSHOT =
  /(^|\/)__snapshots__\/|\.snap$|\.snapshot$|(^|\/)(golden|goldens|testdata\/golden)\//;
const TEST_FILE =
  /(^|\/)(test|tests|__tests__|spec|specs|e2e)\/|\.(test|spec)\.[cm]?[jt]sx?$|_test\.(go|py|rb|exs)$|(^|\/)test_[^/]+\.py$|Tests?\.(java|kt|cs|swift)$|_spec\.rb$/;
const DOCS_FILE =
  /\.(md|mdx|rst|adoc|txt)$|(^|\/)docs?\/|(^|\/)(CHANGELOG|CHANGES|HISTORY|AUTHORS|CONTRIBUTING)[^/]*$/i;
const CONFIG_FILE =
  /(^|\/)\.github\/|(^|\/)\.gitlab-ci\.yml$|(^|\/)(Dockerfile[^/]*|docker-compose[^/]*\.ya?ml|Makefile|Procfile)$|(^|\/)\.[\w-]+rc(\.\w+)?$|\.(ini|cfg|conf|properties)$|(^|\/)(tsconfig[^/]*\.json|biome\.json|\.editorconfig|\.gitignore|\.gitattributes)$/;
const MANIFESTS = new Set([
  "package.json",
  "pyproject.toml",
  "requirements.txt",
  "go.mod",
  "cargo.toml",
  "gemfile",
  "composer.json",
  "pom.xml",
  "build.gradle",
  "build.gradle.kts",
  "pubspec.yaml",
  "mix.exs",
]);

/** A line in a dependency manifest that is only a version declaration. */
const VERSION_LINE =
  /^\s*("[@\w./-]+"\s*:\s*"[~^<>=]*[\w.+-]+"|[\w.-]+\s*(==|>=|~=|<=|=)\s*["']?[\w.*+-]+["']?|[\w.-]+\s*=\s*\{?\s*version\s*=\s*"[^"]+".*|require\s+[\w./-]+\s+v[\w.+-]+|[\w./-]+\s+v\d[\w.+-]*(\s*\/\/ indirect)?|<version>[^<]+<\/version>|gem\s+["'][\w-]+["'],\s*["'][^"']+["'])\s*,?\s*$/;

export interface FileSignalInput {
  path: string;
  raw: RawFileDiff;
  /** First ~20 lines of the file (new side, or old side if deleted), if available. */
  head?: string;
  /** Paths marked linguist-generated / linguist-vendored in .gitattributes. */
  attributes?: (path: string) => { generated?: boolean; vendored?: boolean };
}

export function fileSignals({ path, raw, head, attributes }: FileSignalInput): SignalNote[] {
  const out: SignalNote[] = [];
  const add = (signal: SignalNote["signal"], reason: string) => {
    if (!out.some((s) => s.signal === signal)) out.push({ signal, reason });
  };
  const base = path.split("/").pop()!.toLowerCase();
  const attrs = attributes?.(path) ?? {};

  if (raw.isBinary) add("binary", "Binary file");
  if (LOCKFILES.has(base)) add("lockfile", `Dependency lockfile (${base})`);
  if (attrs.generated) add("generated", "Marked linguist-generated in .gitattributes");
  if (attrs.vendored) add("vendored", "Marked linguist-vendored in .gitattributes");
  for (const [re, why] of GENERATED_PATH) {
    if (re.test(path)) {
      add(re.source.includes("min") ? "minified" : "generated", `Generated: ${why}`);
      break;
    }
  }
  const sample = head ?? firstAddedLines(raw, 20);
  for (const [re, why] of GENERATED_MARKERS) {
    if (re.test(sample)) {
      add("generated", `Generated: ${why}`);
      break;
    }
  }
  if (!raw.isBinary && looksMinified(raw)) add("minified", "Minified: very long lines");
  if (VENDORED.test(path)) add("vendored", "Vendored third-party code");
  if (SNAPSHOT.test(path)) add("snapshot", "Test snapshot / golden file");
  if (TEST_FILE.test(path)) add("test-file", "Test file");
  if (DOCS_FILE.test(path)) add("docs-file", "Documentation");
  if (CONFIG_FILE.test(path)) add("config-file", "Configuration / tooling");
  if (raw.status === "renamed" && raw.hunks.length === 0)
    add("rename-only", `Renamed without content changes (${raw.similarity ?? 100}% similar)`);
  if (MANIFESTS.has(base) && isVersionOnlyChange(raw))
    add("dependency-version", "Only dependency versions changed");
  return out;
}

function firstAddedLines(raw: RawFileDiff, n: number): string {
  const first = raw.hunks[0];
  if (!first || first.newStart > 1) return "";
  return first.lines
    .filter((l) => l.kind !== "del")
    .slice(0, n)
    .map((l) => l.text)
    .join("\n");
}

function looksMinified(raw: RawFileDiff): boolean {
  const added = raw.hunks.flatMap((h) => h.lines.filter((l) => l.kind === "add"));
  if (added.length === 0) return false;
  const avg = added.reduce((a, l) => a + l.text.length, 0) / added.length;
  return avg > 300;
}

function isVersionOnlyChange(raw: RawFileDiff): boolean {
  const changed = raw.hunks.flatMap((h) => h.lines.filter((l) => l.kind !== "context"));
  return (
    changed.length > 0 && changed.every((l) => l.text.trim() === "" || VERSION_LINE.test(l.text))
  );
}

/** Minimal .gitattributes parser for linguist-generated / linguist-vendored. */
export function parseGitAttributes(
  text: string,
): (path: string) => { generated?: boolean; vendored?: boolean } {
  const rules: { re: RegExp; generated?: boolean; vendored?: boolean }[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const [pattern, ...attrs] = line.split(/\s+/);
    if (!pattern) continue;
    const rule: { re: RegExp; generated?: boolean; vendored?: boolean } = {
      re: globToRegExp(pattern),
    };
    for (const a of attrs) {
      if (a === "linguist-generated" || a === "linguist-generated=true") rule.generated = true;
      if (a === "-linguist-generated" || a === "linguist-generated=false") rule.generated = false;
      if (a === "linguist-vendored" || a === "linguist-vendored=true") rule.vendored = true;
      if (a === "-linguist-vendored" || a === "linguist-vendored=false") rule.vendored = false;
    }
    if (rule.generated !== undefined || rule.vendored !== undefined) rules.push(rule);
  }
  return (path) => {
    const out: { generated?: boolean; vendored?: boolean } = {};
    for (const r of rules) {
      if (!r.re.test(path)) continue;
      if (r.generated !== undefined) out.generated = r.generated;
      if (r.vendored !== undefined) out.vendored = r.vendored;
    }
    return out;
  };
}

function globToRegExp(glob: string): RegExp {
  const anchored = glob.includes("/") && !glob.startsWith("**/");
  let g = glob.replace(/^\//, "");
  if (g.endsWith("/")) g += "**";
  let re = "";
  for (let i = 0; i < g.length; i++) {
    const c = g[i]!;
    if (c === "*" && g[i + 1] === "*") {
      re += ".*";
      i++;
      if (g[i + 1] === "/") i++;
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(anchored ? `^${re}$` : `(^|/)${re}$`);
}
