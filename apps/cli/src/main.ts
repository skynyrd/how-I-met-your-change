#!/usr/bin/env node
/**
 * himyc — How I Met Your Change (Epic 02 CLI).
 *
 *   himyc <PR / commit URL | local path, revision or range>
 *   himyc doctor
 *   himyc ls
 */
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { buildInventory, isHardMechanical } from "@himyc/inventory";
import { ClaudeCodeRunner, DEFAULT_PROFILES, ModelRouter, type Profile } from "@himyc/models";
import { analyzeChange, DEFAULT_INVESTIGATION, type PipelineEvent } from "@himyc/pipeline";
import {
  type ChangeStory,
  describeSource,
  EngineError,
  isEngineError,
  type SourceRef,
} from "@himyc/schema";
import {
  GitHubSource,
  GitRunner,
  INPUT_EXAMPLES,
  LocalGitSource,
  parseInput,
  type RawChange,
  TokenChain,
} from "@himyc/sources";
import { Store } from "@himyc/store";
import { renderSummary, StageNarrator } from "./output";

const HELP = `How I Met Your Change — understand a commit or pull request as a story.

Usage
  himyc <input> [options]
  himyc doctor            check git, Claude Code and GitHub access
  himyc ls                list stories you generated

Input
  ${INPUT_EXAMPLES.join("\n  ")}

Options
  --json                  print the story JSON to stdout
  --out <file>            also write {story, bundle} JSON to a file
  --model <alias|id>      use one model for every stage (e.g. opus, sonnet)
  --no-investigation      don't let the model read the repository beyond the diff
  --yes                   don't ask before sending code to the model provider
  --allow-large           continue even when the change is very large
  -h, --help              show this help

Models run through your own installed Claude Code (your Claude plan).
See .plan/research/ai-execution.md for details and caveats.
`;

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      json: { type: "boolean" },
      out: { type: "string" },
      model: { type: "string" },
      "no-investigation": { type: "boolean" },
      yes: { type: "boolean", short: "y" },
      "allow-large": { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help || positionals.length === 0) {
    process.stdout.write(HELP);
    return positionals.length === 0 && !values.help ? 1 : 0;
  }
  const store = new Store();
  if (positionals[0] === "doctor") return doctor(store);
  if (positionals[0] === "ls") {
    for (const s of store.listStories())
      console.log(`${s.id}  ${s.generatedAt.slice(0, 16)}  ${s.status.padEnd(8)}  ${s.title}`);
    return 0;
  }

  const input = positionals.join(" ");
  const ref = parseInput(input);
  const narrator = new StageNarrator(process.stderr);

  narrator.line(`Reading ${describeSource(ref)}`);
  const raw = await resolve(ref, store, narrator);
  const inventory = await buildInventory(raw.unifiedDiff, {
    ...(raw.repoContext.gitattributes ? { gitattributes: raw.repoContext.gitattributes } : {}),
    readHead: (path, side) => raw.files.read(path, side),
  });
  for (const w of raw.warnings) narrator.warn(w.message);

  const runner = new ClaudeCodeRunner();
  const status = await runner.status();
  if (!status.available || status.authenticated === false)
    throw new EngineError(
      status.available ? "PROVIDER_AUTH_FAILED" : "PROVIDER_NOT_INSTALLED",
      status.detail,
      {
        ...(status.fix ? { hint: status.fix } : {}),
      },
    );

  const investigation = { ...DEFAULT_INVESTIGATION, enabled: !values["no-investigation"] };
  if (
    !(await consent(
      store,
      ref,
      raw,
      inventory,
      runner,
      status.billingNote,
      investigation,
      !!values.yes,
    ))
  ) {
    narrator.line("Cancelled. Nothing was sent.");
    return 1;
  }

  const base = DEFAULT_PROFILES["claude-plan"]!;
  const profile: Profile = values.model
    ? { runner: base.runner, default: values.model, roles: {} }
    : base;
  const router = new ModelRouter(new Map([[runner.info.id, runner]]), profile);
  const ac = new AbortController();
  process.once("SIGINT", () => {
    narrator.line("Stopping…");
    ac.abort();
  });

  const { story, bundle } = await analyzeChange(
    {
      source: raw.source,
      meta: raw.meta,
      repoContext: raw.repoContext,
      inventory,
      reader: raw.files,
      warnings: raw.warnings,
    },
    {
      router,
      investigation,
      cache: store.stageCache(),
      signal: ac.signal,
      allowLarge: !!values["allow-large"],
      onEvent: (e: PipelineEvent) => narrator.event(e),
    },
  );
  narrator.done();

  const dir = store.saveStory(story, bundle);
  if (values.out) {
    const { writeFileSync } = await import("node:fs");
    writeFileSync(values.out, JSON.stringify({ story, bundle }, null, 2));
  }
  if (values.json) process.stdout.write(`${JSON.stringify(story, null, 2)}\n`);
  else process.stdout.write(renderSummary(story, dir, bundle.inventory));
  return story.status === "failed" ? 1 : 0;
}

async function resolve(ref: SourceRef, store: Store, narrator: StageNarrator): Promise<RawChange> {
  const onProgress = (e: { phase: string; detail?: string }) =>
    narrator.progress(e.phase, e.detail);
  if (ref.kind === "local-commit" || ref.kind === "local-range")
    return new LocalGitSource().resolve(ref, { onProgress });
  return new GitHubSource({ cacheDir: store.reposDir, auth: new TokenChain() }).resolve(ref, {
    onProgress,
  });
}

/** Egress preview + consent before any code leaves the machine (Epic 13 D13.1). */
async function consent(
  store: Store,
  ref: SourceRef,
  raw: RawChange,
  inventory: Awaited<ReturnType<typeof buildInventory>>,
  runner: ClaudeCodeRunner,
  billingNote: string | undefined,
  investigation: typeof DEFAULT_INVESTIGATION,
  yes: boolean,
): Promise<boolean> {
  const repoKey = "repoPath" in ref ? ref.repoPath : `${ref.host}/${ref.owner}/${ref.repo}`;
  const sent = inventory.units.filter((u) => !isHardMechanical(u));
  const files = new Set(sent.map((u) => u.fileId));
  const excluded = inventory.files.length - files.size;
  const lines = inventory.hunks.filter((h) => files.has(h.fileId)).flatMap((h) => h.lines);
  const kb = Math.ceil(lines.reduce((a, l) => a + l.text.length + 1, 0) / 1024);
  const e = runner.info.egress;
  const preview = [
    "",
    `This story will send code to ${e.recipient} through your Claude Code.`,
    `  Repository     ${repoKey}`,
    `  Code included  ${files.size} file${files.size === 1 ? "" : "s"} · ~${kb} KB of diff, plus surrounding code`,
    `  Also included  ${[
      raw.meta.description ? "the description" : "",
      `${raw.meta.commits.length} commit message${raw.meta.commits.length === 1 ? "" : "s"}`,
      raw.meta.linkedIssues.length
        ? `${raw.meta.linkedIssues.length} linked issue${raw.meta.linkedIssues.length === 1 ? "" : "s"}`
        : "",
      raw.repoContext.readme ? "a README excerpt" : "",
    ]
      .filter(Boolean)
      .join(", ")}`,
    investigation.enabled
      ? `  Investigation  the model may read up to ${investigation.budget.maxCalls} more files (read-only); they're listed afterwards`
      : "  Investigation  off (diff only)",
    ...(excluded
      ? [
          `  Never sent     ${excluded} generated/lock/vendored/binary file${excluded === 1 ? "" : "s"}`,
        ]
      : []),
    `  Billing        ${billingNote ?? "Claude Code's configured account"}`,
    `  Data policy    ${e.policySummary}`,
    "",
  ].join("\n");
  if (store.hasConsent(repoKey, runner.info.id)) return true;
  process.stderr.write(preview);
  if (yes) {
    store.recordConsent(repoKey, runner.info.id);
    return true;
  }
  if (!process.stdin.isTTY)
    throw new EngineError(
      "INPUT_INVALID",
      "Consent is required before sending code to a model provider",
      {
        hint: "Re-run with --yes to accept, or run in an interactive terminal.",
      },
    );
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  const answer = (await rl.question("Continue? [y/N] ")).trim().toLowerCase();
  rl.close();
  if (answer !== "y" && answer !== "yes") return false;
  store.recordConsent(repoKey, runner.info.id);
  return true;
}

async function doctor(store: Store): Promise<number> {
  const ok = (b: boolean) => (b ? "✓" : "✗");
  const git = await new GitRunner()
    .run(["--version"], { cwd: process.cwd(), allowFailure: true })
    .catch(() => null);
  console.log(
    `${ok(Number(process.versions.node.split(".")[0]) >= 22)} node ${process.versions.node}`,
  );
  console.log(`${ok(!!git)} ${git?.trim() ?? "git not found — install git"}`);
  const s = await new ClaudeCodeRunner().status();
  console.log(
    `${ok(s.available && s.authenticated !== false)} Claude Code: ${s.detail}${s.fix ? `\n    → ${s.fix}` : ""}`,
  );
  if (s.billingNote) console.log(`    ${s.billingNote}`);
  const gh = await new TokenChain().getToken();
  console.log(
    `${ok(true)} GitHub: ${gh ? `token from ${gh.source}` : "no token (public repositories only, low rate limit)"}`,
  );
  console.log(`  data directory: ${store.root}`);
  return s.available ? 0 : 1;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (e: unknown) => {
    if (isEngineError(e)) {
      process.stderr.write(
        `\n✗ ${e.message}\n${e.hint ? `  ${e.hint.replace(/\n/g, "\n  ")}\n` : ""}`,
      );
      if (process.env.HIMYC_DEBUG && e.details)
        process.stderr.write(`${JSON.stringify(e.details, null, 2)}\n`);
      process.exit(e.code === "CANCELLED" ? 130 : 1);
    }
    process.stderr.write(`\n✗ Unexpected error: ${(e as Error).stack ?? e}\n`);
    process.exit(2);
  },
);

export type { ChangeStory };
