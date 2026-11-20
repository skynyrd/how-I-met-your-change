/** Keyed by the stage in the call's log file name ("present_C2" -> "Writing a step"). */
const STAGE_NAMES: Record<string, string> = {
  triage: "Sorting the changes",
  classify: "Sorting the changes",
  investigate: "Looking around the repository",
  structure: "Finding the concepts",
  narrative: "Problem and solution",
  present: "Writing a step",
  synthesis: "Putting it together",
  question: "Answering a question",
};

/** Follow-ups complete another call's answer: "present_C2_notes", "assemble_shorten". */
const FOLLOW_UPS: Record<string, string> = {
  notes: "Notes for skipped blocks",
  shorten: "Shortening long texts",
};

export function stageName(stage: string): { name: string; title?: string } {
  const [head = stage, ...rest] = stage.split("_");
  const last = rest.at(-1);
  const name = (last && FOLLOW_UPS[last]) || STAGE_NAMES[head];
  if (!name) return { name: stage };
  const concept = head === "present" ? rest.find((r) => /^C\d+$/.test(r)) : undefined;
  return concept ? { name, title: `Concept ${concept}` } : { name };
}
