/**
 * Readable model names, shared by the engine, the CLI and the reader:
 * "claude-opus-5-5" → "Opus 5.5", "claude-haiku-4-5-20251001" → "Haiku 4.5",
 * "opus" → "Opus". Unknown names come back unchanged.
 */
const FAMILIES = ["opus", "sonnet", "haiku", "fable"] as const;

export function modelLabel(id: string): string {
  const raw = id.trim();
  let s = raw
    .toLowerCase()
    .replace(/^.*anthropic[./]/, "") // provider prefixes (us.anthropic.claude-…)
    .replace(/\[[^\]]*\]$/, "") // context-window suffixes ([1m])
    .replace(/-v\d+(:\d+)?$/, "") // provider version suffixes (-v1:0)
    .replace(/^claude-/, "")
    .replace(/[-@]\d{8}$/, ""); // release dates
  const parts = s.split("-");
  const family = parts.find((p) => (FAMILIES as readonly string[]).includes(p));
  if (!family) return raw;
  const version = parts.filter((p) => /^\d+$/.test(p) && p.length <= 2);
  s = family[0]!.toUpperCase() + family.slice(1);
  return version.length ? `${s} ${version.join(".")}` : s;
}

/** True for a bare alias ("opus") that follows the latest version. */
export function isModelAlias(id: string): boolean {
  return (FAMILIES as readonly string[]).includes(id.trim().toLowerCase());
}

const EFFORT_RANK = ["low", "medium", "high", "xhigh", "max"];

/**
 * The effort a story was told at: the highest any of its calls used. Narrow
 * calls (a summary, a follow-up for a few notes) run capped below the chosen
 * effort, so the highest is the one the reader picked.
 */
export function highestEffort(efforts: Iterable<string | undefined>): string | undefined {
  let best: string | undefined;
  for (const e of efforts)
    if (e && EFFORT_RANK.indexOf(e) > (best ? EFFORT_RANK.indexOf(best) : -1)) best = e;
  return best;
}

/**
 * What a model call of the pipeline is for, in words: "triage:2" → "Sorting
 * the changes, batch 2", "present:C3:notes" → "Notes for skipped blocks of C3".
 */
export function describeCall(call: string): string {
  const [stage = call, part, followUp] = call.split(":");
  if (followUp === "notes") return `Notes for skipped blocks of ${part}`;
  switch (stage) {
    case "triage":
      return part ? `Sorting the changes, batch ${part}` : "Sorting the changes";
    case "classify":
      return "Sorting changes an answer missed";
    case "investigate":
      return "Looking around the repository";
    case "structure":
      return "Finding the concepts";
    case "narrative":
      return "Writing the problem and the solution";
    case "present":
      return part ? `Writing step ${part}` : "Writing a step";
    case "synthesis":
      return "Putting it all together";
    case "assemble":
      return part === "shorten" ? "Shortening long texts" : "Checking every reference";
    default:
      return call;
  }
}

/**
 * The facts behind a failed model call, in words, for the failure panel and
 * the terminal: which call, which model, what it was doing, how long it
 * waited, what Claude Code printed and where its log is.
 */
export function failureFacts(details: Record<string, unknown> | undefined): [string, string][] {
  if (!details) return [];
  const text = (k: string) => (typeof details[k] === "string" ? (details[k] as string) : "");
  const waited = typeof details.waitedMs === "number" ? details.waitedMs : undefined;
  const mins =
    waited === undefined
      ? ""
      : waited < 90_000
        ? `${Math.round(waited / 1000)}s`
        : `${Math.round(waited / 60_000)} min`;
  const facts: [string, string][] = [
    ["Call", text("call")],
    ["Model", text("model")],
    ["What it was doing", text("doing")],
    ["Waited", mins],
    ["Claude Code said", text("stderr")],
    ["Log", text("log")],
  ];
  return facts.filter(([, v]) => v);
}

/**
 * The models a run sends code to, as the consent preview says it: one line
 * when sorting uses the same model and effort as the rest ("Opus 5.5 at xhigh
 * effort for the analysis, writing and sorting"), else one per group.
 */
export function sentToText(
  models: {
    label: string;
    effort?: string | undefined;
    role: "analysis and writing" | "sorting";
  }[],
): string[] {
  const at = (m: { label: string; effort?: string | undefined }) =>
    `${m.label}${m.effort ? ` at ${m.effort} effort` : ""}`;
  const main = models.find((m) => m.role === "analysis and writing");
  const sorting = models.find((m) => m.role === "sorting");
  if (main && sorting && at(main) === at(sorting))
    return [`${at(main)} for the analysis, writing and sorting`];
  return models.map(
    (m) =>
      `${at(m)} for ${m.role === "sorting" ? "sorting the changes" : "the analysis and writing"}`,
  );
}
