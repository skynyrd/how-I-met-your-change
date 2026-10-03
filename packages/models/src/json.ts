/**
 * Extract a JSON value from model text (prompt-and-validate fallback):
 * fenced ```json blocks, else the first balanced object/array.
 */
export function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*\n([\s\S]*?)```/i.exec(text);
  const candidates = fenced ? [fenced[1]!, text] : [text];
  for (const c of candidates) {
    const trimmed = c.trim();
    try {
      return JSON.parse(trimmed);
    } catch {}
    const balanced = firstBalanced(trimmed);
    if (balanced) {
      try {
        return JSON.parse(balanced);
      } catch {
        try {
          return JSON.parse(balanced.replace(/,\s*([}\]])/g, "$1"));
        } catch {}
      }
    }
  }
  throw new SyntaxError("No JSON value found in model output");
}

function firstBalanced(s: string): string | null {
  const start = s.search(/[{[]/);
  if (start < 0) return null;
  const stack: string[] = [];
  let inStr = false;
  let esc = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i]!;
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{" || ch === "[") stack.push(ch === "{" ? "}" : "]");
    else if (ch === "}" || ch === "]") {
      if (stack.pop() !== ch) return null;
      if (stack.length === 0) return s.slice(start, i + 1);
    }
  }
  return null;
}
