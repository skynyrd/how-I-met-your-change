// The offline page ships no Shiki; highlighting comes precomputed.
// vite.export.config.ts points `shiki` here.
export async function createHighlighter(): Promise<never> {
  throw new Error("No syntax highlighter in the offline page");
}
