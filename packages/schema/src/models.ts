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
