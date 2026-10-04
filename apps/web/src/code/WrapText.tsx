import type { ReactNode } from "react";
import type { Tok } from "./syntax";
import { TokSpan } from "./Tok";

/**
 * Wrapped code lines, shared by the story's diff blocks and the Diff page.
 *
 * A wrapped line draws its indentation with `text-indent`/`padding`, not
 * with its spaces: a break after leading spaces (or after an inline box) is
 * a wrap opportunity, so a line whose first name did not fit beside its
 * indentation would leave the indentation alone on an empty first row. The
 * spaces stay in the text in a hidden, absolutely placed span, so copied
 * code keeps them.
 */

/** A line's leading spaces and tabs. */
export const leadOf = (text: string): string => /^[ \t]*/.exec(text)![0];

/** The tokens without their first `n` characters (the line's indentation). */
export function dropLead(tokens: Tok[], n: number): Tok[] {
  const out: Tok[] = [];
  let skip = n;
  for (const t of tokens) {
    if (skip >= t.content.length) {
      skip -= t.content.length;
      continue;
    }
    out.push(skip ? { ...t, content: t.content.slice(skip) } : t);
    skip = 0;
  }
  return out;
}

/** The line's tokens (or its text) with `<wbr>` at the given offsets. */
export function withBreaks(text: string, tokens: Tok[] | undefined, breaks: number[]): ReactNode[] {
  const pieces: Tok[] = tokens ?? [{ content: text, cls: "fg" }];
  const out: ReactNode[] = [];
  let start = 0;
  let b = 0;
  for (const t of pieces) {
    const end = start + t.content.length;
    let from = start;
    while (b < breaks.length && breaks[b]! < end) {
      const at = breaks[b++]!;
      if (at <= 0) continue;
      if (at > from)
        out.push(<TokSpan key={`t${from}`} t={{ ...t, content: text.slice(from, at) }} />);
      out.push(<wbr key={`w${at}`} />);
      from = Math.max(from, at);
    }
    if (from < end)
      out.push(
        <TokSpan
          key={`t${from}`}
          t={from === start ? t : { ...t, content: text.slice(from, end) }}
        />,
      );
    start = end;
  }
  return out;
}
