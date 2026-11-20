// Shared fixture for the golden-run and stage-validator tests: one small,
// fully deterministic change (fixed git identity and dates, so fixed SHAs) and
// a replayer for the model answers recorded for it in `catalog.cassette.json`.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FixtureRepo } from "@himyc/fixtures";
import { buildInventory } from "@himyc/inventory";
import {
  type FakeCall,
  type FakeHandler,
  type FakeReply,
  FakeRunner,
  ModelRouter,
} from "@himyc/models";
import { LocalGitSource } from "@himyc/sources";
import {
  type AnalyzeInput,
  type AnalyzeOptions,
  type AnalyzeResult,
  analyzeChange,
} from "../../src";

export const CASSETTE_PATH = join(import.meta.dirname, "catalog.cassette.json");

const PAGINATION_OLD = `/** Number of pages needed to show \`total\` items, \`perPage\` at a time. */
export function pageCount(total: number, perPage: number): number {
  return Math.floor(total / perPage);
}
`;

const PAGINATION_NEW = `/** Number of pages needed to show \`total\` items, \`perPage\` at a time. */
export function pageCount(total: number, perPage: number): number {
  if (perPage <= 0) {
    throw new RangeError(\`perPage must be positive, got \${perPage}\`);
  }
  return Math.ceil(total / perPage);
}
`;

const TEST_OLD = `import { pageCount } from "./pagination";

test("exact pages", () => {
  expect(pageCount(20, 10)).toBe(2);
});
`;

const TEST_NEW = `import { pageCount } from "./pagination";

test("exact pages", () => {
  expect(pageCount(20, 10)).toBe(2);
});

test("a partial last page still counts", () => {
  expect(pageCount(21, 10)).toBe(3);
});

test("a page size of zero is refused", () => {
  expect(() => pageCount(5, 0)).toThrow(RangeError);
});
`;

const LIST = `import { pageCount } from "./pagination";

export function listResponse(items: Item[], perPage: number) {
  return {
    items: items.slice(0, perPage),
    pages: pageCount(items.length, perPage),
  };
}
`;

export interface CatalogChange {
  input: AnalyzeInput;
  dispose(): void;
}

/** The change: pageCount rounds up and refuses a zero page size; a test; a reformat; a lockfile. */
export async function catalogChange(): Promise<CatalogChange> {
  const repo = new FixtureRepo();
  repo.commit("Initial catalog API", {
    "README.md": "# Catalog\n\nA small product catalog API.\n",
    "package.json": '{\n  "name": "catalog"\n}\n',
    "src/api/pagination.ts": PAGINATION_OLD,
    "src/api/pagination.test.ts": TEST_OLD,
    "src/api/list.ts": LIST,
    "src/util/format.ts": "export const price = (n:number)=>`$${n}`;\n",
    "pnpm-lock.yaml": "lockfileVersion: 9\n",
  });
  const head = repo.commit(
    "Round the page count up\n\nThe last page was dropped when it was only partly full.",
    {
      "src/api/pagination.ts": PAGINATION_NEW,
      "src/api/pagination.test.ts": TEST_NEW,
      "src/util/format.ts": "export const price = (n: number) => `$${n}`;\n",
      "pnpm-lock.yaml": "lockfileVersion: 9\nleft-pad: 1.3.0\n",
    },
  );
  const raw = await new LocalGitSource().resolve({
    kind: "local-commit",
    repoPath: repo.dir,
    rev: head,
  });
  return {
    input: {
      // a stable source: the real one names the temporary directory
      source: { kind: "local-commit", repoPath: "~/code/catalog", rev: head.slice(0, 7) },
      meta: raw.meta,
      repoContext: raw.repoContext,
      inventory: await buildInventory(raw.unifiedDiff),
      reader: raw.files,
    },
    dispose: () => repo.dispose(),
  };
}

export type Cassette = Record<string, FakeReply>;

export function loadCassette(): Cassette {
  return (JSON.parse(readFileSync(CASSETTE_PATH, "utf8")) as { calls: Cassette }).calls;
}

/** The cassette key of a call: its schema, and for a step its concept. */
export function callKey(call: FakeCall): string {
  const name = call.schemaName ?? "text";
  if (name !== "present") return name;
  return `present:${/writing step \d+ of \d+: (C\d+)/.exec(call.prompt)?.[1] ?? "?"}`;
}

/**
 * Replays recorded answers. `override` may answer a call instead (return
 * undefined to fall through), e.g. an invalid first attempt.
 */
export function replay(
  cassette: Cassette,
  override?: (key: string, attempt: number, call: FakeCall) => FakeReply | undefined,
): FakeHandler & { used: string[] } {
  const used: string[] = [];
  const attempts = new Map<string, number>();
  const handler = (call: FakeCall) => {
    const key = callKey(call);
    const attempt = attempts.get(key) ?? 0;
    attempts.set(key, attempt + 1);
    used.push(key);
    const o = override?.(key, attempt, call);
    if (o) return structuredClone(o);
    const rec = cassette[key];
    if (!rec) throw new Error(`no recorded answer for ${key}`);
    return structuredClone(rec);
  };
  return Object.assign(handler, { used });
}

export function runStory(
  input: AnalyzeInput,
  handler: FakeHandler,
  opts: Partial<AnalyzeOptions> = {},
): { runner: FakeRunner; result: Promise<AnalyzeResult> } {
  const runner = new FakeRunner(handler);
  const router = new ModelRouter(new Map([["fake", runner]]), {
    runner: "fake",
    default: "writer-model",
    roles: { light: "light-model", analysis: "analysis-model" },
  });
  return { runner, result: analyzeChange(input, { router, ...opts }) };
}
