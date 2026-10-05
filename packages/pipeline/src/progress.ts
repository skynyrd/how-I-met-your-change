// Live progress per stage (Epic 15 "waiting is part of the story"): a fraction
// where it can be counted honestly, and a one-line summary of what the model
// is doing right now, read from its partially streamed answer.
import type { ActivityPhase, RunnerEvent, ToolCallRecord } from "@himyc/models";
import { modelLabel } from "@himyc/schema";

export interface ProgressEvent {
  type: "progress";
  stage: string;
  /** 0…1 for the whole stage, or undefined when it can't be counted. */
  fraction?: number;
  summary: string;
  activity?: ActivityPhase;
  elapsedMs: number;
  outputChars: number;
  /** The model answering, once Claude Code reports it ("claude-haiku-4-5-20251001"). */
  model?: string;
}

export interface ProgressContext {
  unitPath(unitId: string): string | undefined;
  conceptTitle(conceptId: string): string | undefined;
}

interface CallState {
  phase?: ActivityPhase;
  elapsedMs: number;
  chars: number;
  partialDone: number;
  summary?: string;
  detail?: string;
  model?: string;
  updated: number;
}

interface StageState {
  total?: number;
  completed: number;
  calls: Map<string, CallState>;
  lastEmit: number;
  lastKey: string;
  started: number;
  /** The last model a call of this stage reported (kept after the call ends). */
  model?: string;
}

const THROTTLE_MS = 250;

/** Last complete `"key": "value"` in partial JSON, unescaped. */
export function lastString(json: string, key: string): string | undefined {
  const re = new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`, "g");
  let last: string | undefined;
  for (const m of json.matchAll(re)) last = m[1];
  if (last === undefined) return undefined;
  try {
    return JSON.parse(`"${last}"`) as string;
  } catch {
    return last;
  }
}

export function countKey(json: string, key: string): number {
  return json.match(new RegExp(`"${key}"\\s*:`, "g"))?.length ?? 0;
}

const quote = (s: string, max = 90) => `“${s.length > max ? `${s.slice(0, max - 1)}…` : s}”`;

/** Reads a stage's partial answer: how many items are finished, and what it is writing. */
function describe(
  stage: string,
  call: string,
  json: string,
  ctx: ProgressContext,
): { done?: number; summary?: string } {
  switch (stage) {
    case "triage":
    case "classify": {
      const n = countKey(json, "unitId");
      if (!n)
        return json.includes('"brief"') || json.includes('"statedProblem"')
          ? { done: 0, summary: "Reading the description and the commit messages" }
          : { done: 0 };
      const unit = lastString(json, "unitId");
      // only the summary written after the latest unitId belongs to it
      const summary = lastString(json.slice(json.lastIndexOf('"unitId"')), "summary");
      const path = unit ? ctx.unitPath(unit) : undefined;
      // the unit being written now is not finished until its summary arrives
      const done = Math.max(0, n - (countKey(json, "summary") < n ? 1 : 0));
      if (!unit) return { done, summary: "Sorting the changes" };
      return { done, summary: `${path ?? unit}${summary ? ` — ${quote(summary)}` : ""}` };
    }
    case "investigate": {
      const q = lastString(json, "question");
      return q ? { summary: `Answering ${quote(q)}` } : {};
    }
    case "structure": {
      if (json.includes('"order"')) return { summary: "Choosing the order to teach the concepts" };
      const title = lastString(json, "title");
      const n = countKey(json, "title");
      return title
        ? { summary: `Concept ${n}: ${quote(title)}` }
        : { summary: "Grouping the changes into concepts" };
    }
    case "narrative": {
      if (json.includes('"whyItWorks"')) return { summary: "Explaining why the solution works" };
      if (json.includes('"solution"')) {
        const h = lastString(json.slice(json.indexOf('"solution"')), "headline");
        return { summary: h ? `The solution: ${quote(h)}` : "Writing the solution" };
      }
      if (json.includes('"problem"')) {
        const h = lastString(json.slice(json.indexOf('"problem"')), "headline");
        return { summary: h ? `The problem: ${quote(h)}` : "Writing the problem" };
      }
      const h = lastString(json, "headline");
      return h ? { summary: `Headline: ${quote(h)}` } : {};
    }
    case "present": {
      const id = call.split(":")[1] ?? "";
      const title = ctx.conceptTitle(id);
      const blocks = countKey(json, "type");
      const what = json.includes('"annotations"')
        ? "annotating the code"
        : json.includes('"why"')
          ? "explaining why"
          : blocks
            ? `paragraph ${blocks}`
            : "starting";
      return { summary: `${title ? quote(title, 60) : id} — ${what}` };
    }
    case "synthesis":
      if (json.includes('"answers"')) return { summary: "Answering the seven questions" };
      if (json.includes('"flow"')) return { summary: "Drawing how the pieces fit together" };
      return { summary: "Summarizing the whole change" };
    default:
      return {};
  }
}

/** "Opus 5.5" once Claude Code has said which model answers, else "Claude". */
const who = (c: CallState) => (c.model ? modelLabel(c.model) : "Claude");

function activityText(c: CallState): string | undefined {
  const secs = `${Math.round(c.elapsedMs / 1000)}s`;
  switch (c.phase) {
    case "queued":
      return "Waiting for a free Claude Code slot";
    case "launching":
      return c.elapsedMs > 8000 ? `Starting Claude Code… ${secs}` : "Starting Claude Code";
    case "started":
      return c.detail ?? "Claude Code started";
    case "thinking":
      return `${who(c)} is thinking · ${secs}`;
    case "writing":
      return `${who(c)} is writing · ${secs}`;
    case "using-tool":
      return c.detail ? `Using ${c.detail}` : "Reading the repository";
    case "silent":
      return c.detail ?? "No output from Claude Code";
    default:
      return undefined;
  }
}

export class ProgressTracker {
  private readonly stages = new Map<string, StageState>();

  constructor(
    private readonly emit: (e: ProgressEvent) => void,
    private readonly ctx: ProgressContext,
  ) {}

  /** The number of countable items in a stage (units to sort, concepts to write). */
  total(stage: string, total: number) {
    this.state(stage).total = total;
  }

  /** Feed one model call's runner events. */
  runner(stage: string, call: string, e: RunnerEvent) {
    const c = this.call(stage, call);
    if (e.type === "activity") {
      const changed = c.phase !== e.phase || (!!e.model && c.model !== e.model);
      c.phase = e.phase;
      c.elapsedMs = e.elapsedMs;
      c.chars = Math.max(c.chars, e.outputChars);
      if (e.detail) c.detail = e.detail;
      if (e.model) {
        c.model = e.model;
        this.state(stage).model = e.model;
      }
      c.updated = Date.now();
      this.flush(stage, changed || e.phase === "silent");
    } else if (e.type === "partial") {
      const d = describe(stage, call, e.json, this.ctx);
      if (d.done !== undefined) c.partialDone = d.done;
      if (d.summary) c.summary = d.summary;
      c.chars = Math.max(c.chars, e.json.length);
      c.updated = Date.now();
      this.flush(stage, false);
    } else if (e.type === "retry") {
      c.summary = e.api
        ? `Anthropic's API is busy: Claude Code is retrying (attempt ${e.attempt}${e.reason ? `, ${e.reason.slice(0, 40)}` : ""})`
        : `Asking Claude to fix its answer (${e.reason.slice(0, 80)})`;
      c.updated = Date.now();
      this.flush(stage, true);
    }
  }

  tool(stage: string, call: string, record: ToolCallRecord) {
    const c = this.call(stage, call);
    const a = record.args as { path?: string; pattern?: string; name?: string };
    const what = a.path ?? a.name ?? a.pattern ?? "";
    c.summary = `${record.tool.replace(/_/g, " ")} ${what}`.trim();
    c.updated = Date.now();
    this.flush(stage, true);
  }

  /** A call finished (or came from the cache) and completed `done` countable items. */
  finish(stage: string, call: string, done: number) {
    const s = this.state(stage);
    s.calls.delete(call);
    s.completed += done;
    this.flush(stage, true);
  }

  private state(stage: string): StageState {
    let s = this.stages.get(stage);
    if (!s) {
      s = { completed: 0, calls: new Map(), lastEmit: 0, lastKey: "", started: Date.now() };
      this.stages.set(stage, s);
    }
    return s;
  }

  private call(stage: string, call: string): CallState {
    const s = this.state(stage);
    let c = s.calls.get(call);
    if (!c) {
      c = { elapsedMs: 0, chars: 0, partialDone: 0, updated: Date.now() };
      s.calls.set(call, c);
    }
    return c;
  }

  private flush(stage: string, force: boolean) {
    const s = this.state(stage);
    const now = Date.now();
    if (!force && now - s.lastEmit < THROTTLE_MS) return;
    const calls = [...s.calls.values()];
    const latest = calls.sort((a, b) => b.updated - a.updated)[0];
    const inflight = calls.reduce((a, c) => a + c.partialDone, 0);
    const fraction =
      s.total !== undefined && s.total > 0
        ? Math.min(1, (s.completed + inflight) / s.total)
        : undefined;
    // a silent or queued call is the most important thing to say
    const summary =
      (latest?.phase === "silent" || latest?.phase === "queued"
        ? activityText(latest)
        : undefined) ??
      latest?.summary ??
      (latest ? activityText(latest) : undefined) ??
      (s.total ? `${s.completed} of ${s.total} done` : "Working");
    const model = latest?.model ?? s.model;
    const key = `${summary}|${fraction?.toFixed(3)}|${latest?.phase}|${model}`;
    if (!force && key === s.lastKey && now - s.lastEmit < 2000) return;
    s.lastEmit = now;
    s.lastKey = key;
    this.emit({
      type: "progress",
      stage,
      ...(fraction !== undefined ? { fraction } : {}),
      summary,
      ...(latest?.phase ? { activity: latest.phase } : {}),
      elapsedMs: now - s.started,
      outputChars: calls.reduce((a, c) => a + c.chars, 0),
      ...(model ? { model } : {}),
    });
  }
}
