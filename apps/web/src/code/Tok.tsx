import type { Tok } from "./highlight";
import "./syntax.css";

/**
 * One highlighted token, colored by the active theme's `--syn-*` variables
 * through the classes in syntax.css. Plain text (the `fg` class, neither
 * bold nor italic) needs no element: code lines are `--syn-fg` already.
 */
export function TokSpan({ t }: { t: Tok }) {
  if (t.cls === "fg" && !t.bold && !t.italic) return t.content;
  return <span className={classOf(t)}>{t.content}</span>;
}

const classOf = (t: Tok) => `syn-${t.cls}${t.bold ? " syn-b" : ""}${t.italic ? " syn-i" : ""}`;
