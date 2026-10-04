// The offline page ships no highlight worker (D16.3): highlighting comes
// precomputed. vite.export.config.ts points `./highlightClient` here, so the
// page bundles neither the worker nor Shiki.
import type { Tok } from "../../code/syntax";

export function highlightOffThread(
  _code: string,
  _lang: string,
  _priority: number,
): Promise<Tok[][] | null> | null {
  return null;
}
