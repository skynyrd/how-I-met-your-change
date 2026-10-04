/**
 * What Claude Code's model aliases resolved to when this version shipped
 * (Epic 06). The engine learns newer versions from the models that actually
 * answer; this table is only the starting point.
 */
export const LATEST_MODELS: Readonly<Record<string, string>> = {
  opus: "claude-opus-5-5",
  sonnet: "claude-sonnet-5-5",
  haiku: "claude-haiku-4-5-20251001",
  fable: "claude-fable-5-1",
};

/** Full model names offered to pin a version, newest family first. */
export const PINNED_MODELS: readonly string[] = [
  "claude-fable-5-1",
  "claude-opus-5-5",
  "claude-sonnet-5-5",
  "claude-haiku-4-5-20251001",
];
