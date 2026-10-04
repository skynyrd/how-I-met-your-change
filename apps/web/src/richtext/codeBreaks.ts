/** Inline code at least this long offers break points of its own. */
export const CODE_BREAK_MIN = 24;

/**
 * Where long inline code may wrap (pure): before a member access
 * (`.orderStatusPath`) and after an opening bracket, a comma or a slash.
 * The pieces join back to the code; short code stays one piece.
 */
export function codeBreakParts(code: string): string[] {
  if (code.length < CODE_BREAK_MIN) return [code];
  return code.split(/(?<=[(,/])(?=.)|(?<=[\w)\]])(?=\.\w)/);
}
