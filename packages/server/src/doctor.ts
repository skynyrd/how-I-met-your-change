// `himyc doctor` for the browser: local checks only, never a model call (no quota).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { DoctorCheck, DoctorReport, RecentCall } from "@himyc/schema";
import { GitRunner, TokenChain } from "@himyc/sources";
import type { Engine } from "./engine";

export async function doctor(engine: Engine): Promise<DoctorReport> {
  const checks: DoctorCheck[] = [];
  const node = Number(process.versions.node.split(".")[0]);
  checks.push({
    id: "node",
    label: "Node.js",
    ok: node >= 22,
    detail: `node ${process.versions.node}`,
    ...(node >= 22 ? {} : { fix: "Install Node.js 22 or newer." }),
  });
  const git = await new GitRunner()
    .run(["--version"], { cwd: process.cwd(), allowFailure: true })
    .catch(() => null);
  checks.push({
    id: "git",
    label: "git",
    ok: !!git,
    detail: git?.trim() || "git was not found",
    ...(git ? {} : { fix: "Install git and make sure it is on PATH." }),
  });
  // `claude --version` and `claude auth status`: neither talks to a model
  const claude = await engine.runner.status();
  checks.push({
    id: "claude",
    label: "Claude Code",
    ok: claude.available && claude.authenticated !== false,
    detail: claude.detail,
    ...(claude.fix ? { fix: claude.fix } : {}),
  });
  const gh = await new TokenChain().getToken().catch(() => null);
  checks.push({
    id: "github",
    label: "GitHub",
    ok: true,
    detail: gh
      ? `token from ${gh.source}`
      : "no token — public repositories only, with a low rate limit",
  });
  // only a chosen folder can go wrong: the default one is made when it is needed
  const folder = engine.store.storiesFolder();
  if (!folder.usable)
    checks.push({
      id: "stories",
      label: "Stories folder",
      ok: false,
      detail: `${folder.path} is missing or can't be written to`,
      fix: "Connect its disk, or choose another folder in Settings.",
    });
  return {
    checks,
    claude: {
      available: claude.available,
      authenticated: claude.authenticated,
      detail: claude.detail,
      ...(claude.billingNote ? { billingNote: claude.billingNote } : {}),
    },
    dataDir: engine.store.root,
    storiesDir: folder.path,
    logDir: engine.logDir,
    recentCalls: recentCalls(engine.logDir),
  };
}

/** Summaries of the newest diagnostics logs (written by the Claude Code runner). */
export function recentCalls(dir: string, limit = 40): RecentCall[] {
  let files: string[];
  try {
    files = readdirSync(dir)
      .filter((f) => f.endsWith(".jsonl"))
      .sort()
      .reverse()
      .slice(0, limit);
  } catch {
    return [];
  }
  return files.flatMap((file) => {
    try {
      const lines = readFileSync(join(dir, file), "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l) as Record<string, unknown>);
      const head = lines[0] ?? {};
      const args = Array.isArray(head.args) ? (head.args as string[]) : [];
      const flag = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
      const init = lines.find((l) => l.type === "system" && l.subtype === "init");
      const end = lines.find((l) => typeof l.end === "string");
      const silent = lines.findLast((l) => typeof l.silentForMs === "number");
      const stage = file.replace(/^[\dT-]+Z-/, "").replace(/\.jsonl$/, "");
      const model = flag("--model");
      const effort = flag("--effort");
      const served = typeof init?.model === "string" ? init.model.slice(0, 100) : undefined;
      const call: RecentCall = {
        file,
        stage,
        startedAt: statSync(join(dir, file)).birthtime.toISOString(),
        outcome: end ? (end.end === "ok" ? "ok" : "error") : "unfinished",
        ...(model ? { model } : {}),
        ...(served ? { servedModel: served } : {}),
        ...(effort ? { effort } : {}),
        ...(init ? { startedAfterMs: Number(init.t) } : {}),
        ...(end ? { durationMs: Number(end.t) } : {}),
      };
      const detail =
        end && end.end !== "ok"
          ? String(end.end)
          : !init && silent
            ? `Claude Code never started answering (quiet for ${Math.round(Number(silent.silentForMs) / 1000)}s)${silent.stderrTail ? ` — ${String(silent.stderrTail)}` : ""}`
            : undefined;
      if (detail) call.detail = detail.slice(0, 400);
      return [call];
    } catch {
      return [];
    }
  });
}
