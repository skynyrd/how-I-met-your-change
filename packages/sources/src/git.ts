import { spawn } from "node:child_process";
import { EngineError } from "@himyc/schema";

export interface GitRunOptions {
  cwd: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Extra HTTP header for authenticated fetches; passed per command, never stored. */
  authHeader?: string;
  /** Return null instead of throwing on non-zero exit. */
  allowFailure?: boolean;
  /** Return raw bytes (for blobs). */
  binary?: boolean;
  input?: string;
}

/** Hard-wired config for every invocation (Epic 13: never run repo hooks, no prompts). */
const BASE_CONFIG = [
  "-c",
  "core.hooksPath=",
  // a repository's own config must never run a program (the browser now checks
  // any folder typed on the home page, read-only)
  "-c",
  "core.fsmonitor=false",
  "-c",
  "core.quotePath=false",
  "-c",
  "core.autocrlf=false",
  "-c",
  "diff.external=",
  "-c",
  "protocol.file.allow=always",
];

export const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

export class GitRunner {
  constructor(private readonly gitBinary = "git") {}

  run(args: string[], opts: GitRunOptions & { binary: true }): Promise<Buffer | null>;
  run(args: string[], opts: GitRunOptions): Promise<string | null>;
  run(args: string[], opts: GitRunOptions): Promise<string | Buffer | null> {
    const config = [...BASE_CONFIG];
    if (opts.authHeader) config.push("-c", `http.extraHeader=${opts.authHeader}`);
    const fullArgs = [...config, ...args];
    return new Promise((resolve, reject) => {
      const child = spawn(this.gitBinary, fullArgs, {
        cwd: opts.cwd,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: "0",
          GIT_ASKPASS: "",
          SSH_ASKPASS: "",
          LC_ALL: "C",
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_OPTIONAL_LOCKS: "0",
        },
        stdio: [opts.input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
        signal: opts.signal,
      });
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      child.stdout!.on("data", (d: Buffer) => out.push(d));
      child.stderr!.on("data", (d: Buffer) => err.push(d));
      if (opts.input !== undefined) child.stdin!.end(opts.input);
      const timer = opts.timeoutMs
        ? setTimeout(() => child.kill("SIGTERM"), opts.timeoutMs)
        : undefined;
      child.on("error", (e: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        if (e.name === "AbortError") reject(new EngineError("CANCELLED", "Cancelled"));
        else if (e.code === "ENOENT")
          reject(
            new EngineError("GIT_MISSING", "git is not installed or not on PATH", {
              hint: "Install git (https://git-scm.com) and try again.",
            }),
          );
        else reject(e);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        const stdout = Buffer.concat(out);
        if (code === 0) return resolve(opts.binary ? stdout : stdout.toString("utf8"));
        if (opts.allowFailure) return resolve(null);
        const stderr = redact(Buffer.concat(err).toString("utf8").trim());
        reject(
          new EngineError("GIT_FAILED", `git ${redactArgs(args).join(" ")} failed: ${stderr}`, {
            details: { exitCode: code },
          }),
        );
      });
    });
  }
}

/** Remove anything that looks like a credential from git output (Epic 13 redaction). */
export function redact(s: string): string {
  return s
    .replace(/(Authorization:\s*)(Bearer|Basic|token)\s+\S+/gi, "$1$2 ***")
    .replace(/(https?:\/\/)[^@/\s]+@/g, "$1***@")
    .replace(/\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, "***");
}

function redactArgs(args: string[]): string[] {
  return args.map((a) => redact(a));
}
