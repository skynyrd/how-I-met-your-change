// The offline page ships no Shiki (D16.3): highlighting comes precomputed.
// vite.export.config.ts points `shiki` here.
export async function createHighlighter(): Promise<never> {
  throw new Error("No syntax highlighter in the offline page");
}
