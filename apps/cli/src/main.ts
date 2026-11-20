#!/usr/bin/env node
// himyc: the How I Met Your Change command line.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  describeSource,
  EngineError,
  type ErrorCode,
  failureFacts,
  isEngineError,
  isExcludedModel,
  ModelChoice,
  modelLabel,
} from "@himyc/schema";
import { Engine, type RunningServer, doctor as runDoctor, startServer } from "@himyc/server";
import { INPUT_EXAMPLES, parseInput } from "@himyc/sources";
import { Store } from "@himyc/store";
import { EXPORT_HELP, exportCommand } from "./export";
import { renderList, renderPreview, renderSummary, StageNarrator } from "./output";
import { SETTINGS_HELP, settingsCommand } from "./settings";
import { usageCommand } from "./usage";

const HELP = `How I Met Your Change: understand a commit or pull request as a story.

Usage
  himyc <input> [options]   tell the story of a change and open it in your browser
  himyc open                open your library of stories in the browser
  himyc doctor              check git, Claude Code and GitHub access
  himyc ls                  list stories you generated
  himyc settings            the models, the folder stories are saved in and the
                            export file names (himyc settings --help to change them)
  himyc usage [story]       what each model call of a story used, in tokens
                            (the latest story unless you give the start of an id)
  himyc export <story>      write a story as an offline page, Markdown or JSON
                            (himyc export --help for details)

Input
  ${INPUT_EXAMPLES.join("\n  ")}

Options
  --json                  print the story JSON to stdout (no browser)
  --out <file>            also write {story, bundle} JSON to a file
  --model <alias|name>    this run only: model for analysis and writing (sorting
                          follows it unless your settings say otherwise)
  --effort <level>        this run only: effort (low, medium, high, xhigh, max)
  --no-investigation      don't let the model read the repository beyond the diff
  --yes                   don't ask before sending code to the model provider
  --allow-large           continue even when the change is very large
  --clone-large           clone a repository over 1 GB (otherwise: use a local copy of it)
  --no-open               don't open the browser; print the reader's address
  --port <n>              serve the reader on this port (default: a free one)
  -h, --help              show this help

When the terminal isn't interactive (or with --json), himyc prints the story
and exits instead of serving the reader.

Models run through your own installed Claude Code (your Claude plan).
See docs/claude-code.md for details and caveats.
`;

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      json: { type: "boolean" },
      out: { type: "string" },
      model: { type: "string" },
      effort: { type: "string" },
      "sorting-model": { type: "string" },
      "sorting-effort": { type: "string" },
      "questions-model": { type: "string" },
      "questions-effort": { type: "string" },
      reset: { type: "boolean" },
      "explain-tests": { type: "string" },
      "stories-dir": { type: "string" },
      "no-move": { type: "boolean" },
      "export-name": { type: "string" },
      watch: { type: "string" },
      unwatch: { type: "string" },
      "no-investigation": { type: "boolean" },
      yes: { type: "boolean", short: "y" },
      "allow-large": { type: "boolean" },
      "clone-large": { type: "boolean" },
      "no-open": { type: "boolean" },
      port: { type: "string" },
      dev: { type: "boolean" },
      help: { type: "boolean", short: "h" },
      format: { type: "string" },
      output: { type: "string", short: "o" },
      "no-qa": { type: "boolean" },
    },
  });
  if (positionals[0] === "export" && values.help) {
    process.stdout.write(EXPORT_HELP);
    return 0;
  }
  if (positionals[0] === "settings" && values.help) {
    process.stdout.write(SETTINGS_HELP);
    return 0;
  }
  if (values.help || positionals.length === 0) {
    process.stdout.write(HELP);
    return positionals.length === 0 && !values.help ? 1 : 0;
  }
  const store = new Store();
  const port = values.port ? Number(values.port) : undefined;
  if (port !== undefined && !(Number.isInteger(port) && port > 0 && port < 65536))
    throw new EngineError("INPUT_INVALID", `Not a port number: ${values.port}`);
  if (positionals[0] === "ls") {
    const folder = store.storiesFolder();
    if (!folder.usable)
      process.stderr.write(
        `The stories folder ${folder.path} is missing or can't be written to: connect its disk, or choose another with \`himyc settings --stories-dir\`.\n`,
      );
    process.stdout.write(renderList(store.listStories()));
    return 0;
  }
  if (positionals[0] === "usage") return usageCommand(store, positionals[1]);
  if (positionals[0] === "export")
    return exportCommand(
      store,
      {
        target: positionals[1],
        ...(values.format ? { format: values.format } : {}),
        ...(values.output ? { output: values.output } : {}),
        qa: !values["no-qa"],
        yes: !!values.yes,
      },
      {
        webRoot,
        // ask only someone who can answer
        confirm: process.stdin.isTTY && process.stderr.isTTY ? ask : null,
      },
    );
  const engine = new Engine({ store });
  if (positionals[0] === "settings")
    return settingsCommand(engine, {
      ...(values.model !== undefined ? { model: values.model } : {}),
      ...(values.effort !== undefined ? { effort: values.effort } : {}),
      ...(values["sorting-model"] !== undefined
        ? { "sorting-model": values["sorting-model"] }
        : {}),
      ...(values["sorting-effort"] !== undefined
        ? { "sorting-effort": values["sorting-effort"] }
        : {}),
      ...(values["questions-model"] !== undefined
        ? { "questions-model": values["questions-model"] }
        : {}),
      ...(values["questions-effort"] !== undefined
        ? { "questions-effort": values["questions-effort"] }
        : {}),
      ...(values["explain-tests"] !== undefined
        ? { "explain-tests": values["explain-tests"] }
        : {}),
      ...(values["stories-dir"] !== undefined ? { "stories-dir": values["stories-dir"] } : {}),
      ...(values["export-name"] !== undefined ? { "export-name": values["export-name"] } : {}),
      ...(values["no-move"] ? { "no-move": true } : {}),
      ...(values.watch !== undefined ? { watch: values.watch } : {}),
      ...(values.unwatch !== undefined ? { unwatch: values.unwatch } : {}),
      ...(values.reset ? { reset: true } : {}),
    });
  if (positionals[0] === "doctor") return doctor(engine);
  if (positionals[0] === "open") {
    const server = await serveReader(engine, { port, dev: !!values.dev });
    show(server, "/", !values["no-open"], !!values.dev);
    process.stderr.write("Press Ctrl-C to stop the reader.\n");
    await stopOnInterrupt(server);
    return 0;
  }

  // --model/--effort change this run only; everything else comes from the settings
  const models = ModelChoice.safeParse({
    main: { model: values.model, effort: values.effort },
  });
  if (!models.success)
    throw new EngineError("INPUT_INVALID", "Unknown model or effort", {
      hint: "Effort is one of low, medium, high, xhigh, max; models look like opus or claude-opus-5-5.",
    });
  if (values.model && isExcludedModel(values.model))
    throw new EngineError("INPUT_INVALID", `${values.model} is not used by this app`, {
      hint: "Choose Opus, Sonnet or Fable.",
    });

  const input = positionals.join(" ");
  const narrator = new StageNarrator(process.stderr);
  narrator.line(`Reading ${describeSource(parseInput(input))}`);
  const prepared = await engine.prepare(
    input,
    (phase, detail) => narrator.progress(phase, detail),
    values["clone-large"] ? { allowLargeClone: true } : {},
  );
  for (const w of prepared.raw.warnings) narrator.warn(w.message);
  const status = await engine.checkRunner();

  const investigation = !values["no-investigation"];
  if (!engine.hasConsent(prepared)) {
    process.stderr.write(
      renderPreview(engine.preview(prepared, status, investigation, models.data), {
        allowLarge: !!values["allow-large"],
      }),
    );
    if (!values.yes && !(await ask("Continue? [y/N] "))) {
      narrator.line("Cancelled. Nothing was sent.");
      return 1;
    }
    engine.recordConsent(prepared);
  }
  const opts = {
    investigation,
    allowLarge: !!values["allow-large"],
    models: models.data,
    onEvent: narrator.event.bind(narrator),
  };

  // Interactive: serve the reader and follow along in the browser.
  if (!values.json && process.stdout.isTTY) {
    const server = await serveReader(engine, { port, dev: !!values.dev });
    const job = server.jobs.startPrepared(prepared, opts, input);
    const path = `/s/${engine.storyId(prepared, models.data)}`;
    show(server, path, !values["no-open"], !!values.dev);
    let stopping = false;
    const stop = () => {
      if (stopping) process.exit(130);
      stopping = true;
      narrator.line("Stopping…");
      server.jobs.cancel(job.id);
    };
    process.on("SIGINT", stop);
    await job.done;
    process.off("SIGINT", stop);
    const end = job.events.at(-1);
    if (end?.type === "error") {
      await server.close();
      throw new EngineError(end.error.code as ErrorCode, end.error.message, {
        ...(end.error.hint ? { hint: end.error.hint } : {}),
        ...(end.error.details ? { details: end.error.details } : {}),
      });
    }
    narrator.done();
    const saved = store.loadStory(job.storyId!)!;
    if (values.out) writeOut(values.out, saved);
    process.stdout.write(
      renderSummary(saved.story, store.storyDir(saved.story.id), saved.bundle.inventory),
    );
    process.stderr.write(`Reading at ${server.origin}${path}. Press Ctrl-C to stop the reader.\n`);
    await stopOnInterrupt(server);
    return saved.story.status === "failed" ? 1 : 0;
  }

  const ac = new AbortController();
  process.once("SIGINT", () => {
    narrator.line("Stopping…");
    ac.abort();
  });
  const { story, bundle, dir } = await engine.generate(prepared, { ...opts, signal: ac.signal });
  narrator.done();
  if (values.out) writeOut(values.out, { story, bundle });
  if (values.json) process.stdout.write(`${JSON.stringify(story, null, 2)}\n`);
  else process.stdout.write(renderSummary(story, dir, bundle.inventory));
  return story.status === "failed" ? 1 : 0;
}

function writeOut(file: string, value: unknown) {
  writeFileSync(file, JSON.stringify(value, null, 2));
}

async function ask(question: string): Promise<boolean> {
  if (!process.stdin.isTTY)
    throw new EngineError(
      "INPUT_INVALID",
      "Consent is required before sending code to a model provider",
      { hint: "Re-run with --yes to accept, or run in an interactive terminal." },
    );
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  const answer = (await rl.question(question)).trim().toLowerCase();
  rl.close();
  return answer === "y" || answer === "yes";
}

/** The built reader (apps/web/dist), unless HIMYC_WEB_ROOT points elsewhere. */
function webRoot(): string | undefined {
  if (process.env.HIMYC_WEB_ROOT)
    return existsSync(process.env.HIMYC_WEB_ROOT) ? process.env.HIMYC_WEB_ROOT : undefined;
  const app = fileURLToPath(new URL("../../web", import.meta.url));
  const dist = join(app, "dist");
  if (existsSync(join(app, "package.json")) && readerIsStale(app, dist)) buildReader(app);
  return existsSync(join(dist, "index.html")) ? dist : undefined;
}

/** In a source checkout: is any file the reader is built from newer than the build? */
function readerIsStale(app: string, dist: string): boolean {
  // the live reader and the offline export template
  const built = Math.min(
    mtime(join(dist, "index.html")),
    mtime(join(dist, "export", "reader.html")),
  );
  if (built === 0) return true;
  const root = join(app, "..", "..");
  const sources = [
    join(app, "src"),
    join(app, "index.html"),
    join(app, "vite.config.ts"),
    join(app, "vite.export.config.ts"),
    join(app, "package.json"),
    join(root, "packages", "schema", "src"),
    join(root, "packages", "fixtures", "data"),
  ];
  return sources.some((p) => newest(p) > built);
}

function mtime(p: string): number {
  try {
    return statSync(p).mtimeMs;
  } catch {
    return 0;
  }
}

function newest(p: string): number {
  let t = mtime(p);
  try {
    if (statSync(p).isDirectory())
      for (const e of readdirSync(p)) t = Math.max(t, newest(join(p, e)));
  } catch {}
  return t;
}

function buildReader(app: string) {
  process.stderr.write("Building the reader (it changed since the last build)…\n");
  const vite = join(app, "node_modules", "vite", "bin", "vite.js");
  const build = (...config: string[]) =>
    spawnSync(process.execPath, [vite, "build", ...config, "--logLevel", "warn"], {
      cwd: app,
      stdio: ["ignore", "ignore", "inherit"],
    }).status === 0;
  // the live reader first (it empties dist/), then the offline reader template
  if (!build() || !build("-c", "vite.export.config.ts"))
    process.stderr.write("The reader could not be built. Run `pnpm build:web` to see why.\n");
}

const VITE_DEV = "http://localhost:5173";

async function serveReader(engine: Engine, o: { port: number | undefined; dev: boolean }) {
  const root = webRoot();
  if (!root && !o.dev)
    process.stderr.write("The reader isn't built yet. Run `pnpm build:web` first.\n");
  return startServer({
    engine,
    ...(o.port ? { port: o.port } : {}),
    ...(root ? { webRoot: root } : {}),
    // a fixed token for automated browser tests
    ...(process.env.HIMYC_SERVER_TOKEN ? { token: process.env.HIMYC_SERVER_TOKEN } : {}),
    ...(o.dev ? { allowedOrigins: [VITE_DEV] } : {}),
  });
}

function show(server: RunningServer, path: string, open: boolean, dev: boolean) {
  const url = dev ? `${VITE_DEV}${path}#token=${server.token}` : server.url(path);
  process.stderr.write(`\nThe reader: ${url}\n\n`);
  if (open) openBrowser(url);
}

function openBrowser(url: string) {
  const [cmd, args] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : ["xdg-open", [url]];
  try {
    const child = spawn(cmd, args as string[], { stdio: "ignore", detached: true });
    child.on("error", () => {}); // the address is printed anyway
    child.unref();
  } catch {}
}

/** Ctrl-C closes the reader; a second Ctrl-C (or a stuck close) exits at once. */
function stopOnInterrupt(server: RunningServer): Promise<void> {
  return new Promise((resolve) => {
    let stopping = false;
    process.on("SIGINT", () => {
      if (stopping) process.exit(130);
      stopping = true;
      setTimeout(() => process.exit(0), 2000).unref();
      server.close().then(resolve);
    });
  });
}

async function doctor(engine: Engine): Promise<number> {
  const r = await runDoctor(engine);
  for (const c of r.checks)
    console.log(`${c.ok ? "✓" : "✗"} ${c.label}: ${c.detail}${c.fix ? `\n    → ${c.fix}` : ""}`);
  if (r.claude.billingNote) console.log(`    ${r.claude.billingNote}`);
  console.log(`  data directory: ${r.dataDir}`);
  if (r.storiesDir) console.log(`  stories folder: ${r.storiesDir}`);
  if (r.recentCalls.length) {
    console.log(`\nRecent Claude Code calls (logs in ${r.logDir}):`);
    for (const c of r.recentCalls) {
      const took = c.durationMs !== undefined ? `${Math.round(c.durationMs / 1000)}s` : "-";
      const start =
        c.startedAfterMs !== undefined
          ? `started after ${(c.startedAfterMs / 1000).toFixed(1)}s`
          : "never started";
      const model = c.servedModel ?? c.model;
      const who = `${model ? modelLabel(model) : ""}${c.effort ? ` at ${c.effort}` : ""}`;
      console.log(
        `  ${c.outcome === "ok" ? "✓" : c.outcome === "error" ? "✗" : "…"} ${c.stage.padEnd(16)} ${who.padEnd(18)} ${start}, ${c.outcome} ${took}${c.detail ? `\n      ${c.detail}` : ""}`,
      );
    }
  }
  return r.checks.every((c) => c.ok) ? 0 : 1;
}

/**
 * Exit once stdout and stderr have flushed. Writes to a pipe are asynchronous
 * on macOS and Windows, so exiting at once cut `himyc --json | …` and
 * `himyc export … -o -` short at 64 KB there.
 */
function exitWhenFlushed(code: number): void {
  process.exitCode = code;
  let open = 2;
  const done = () => {
    if (--open === 0) process.exit(code);
  };
  process.stdout.write("", done);
  process.stderr.write("", done);
}

main(process.argv.slice(2)).then(exitWhenFlushed, (e: unknown) => {
  if (isEngineError(e)) {
    const facts = failureFacts(
      e.details && typeof e.details === "object"
        ? (e.details as Record<string, unknown>)
        : undefined,
    );
    process.stderr.write(
      `\n✗ ${e.message}\n${facts.map(([k, v]) => `  ${`${k}:`.padEnd(19)}${v}\n`).join("")}${e.hint ? `  ${e.hint.replace(/\n/g, "\n  ")}\n` : ""}`,
    );
    if (process.env.HIMYC_DEBUG && e.details)
      process.stderr.write(`${JSON.stringify(e.details, null, 2)}\n`);
    exitWhenFlushed(e.code === "CANCELLED" ? 130 : 1);
    return;
  }
  process.stderr.write(`\n✗ Unexpected error: ${(e as Error).stack ?? e}\n`);
  exitWhenFlushed(2);
});
