/** Inline code at least this long offers break points of its own. */
export const CODE_BREAK_MIN = 24;

/**
 * Splits long inline code before a member access (`.orderStatusPath`) and
 * after an opening bracket, comma or slash. Short code stays one piece.
 */
export function codeBreakParts(code: string): string[] {
  if (code.length < CODE_BREAK_MIN) return [code];
  return code.split(/(?<=[(,/])(?=.)|(?<=[\w)\]])(?=\.\w)/);
}
