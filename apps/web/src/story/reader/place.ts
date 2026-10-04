/**
 * The reader's place in a story (pure helpers + best-effort storage): the
 * step and the note, kept in the address (`#c-C1/7`) and in this tab's
 * session, so a reload, the Diff page's `d` and the top bar's Story link all
 * come back to the same note.
 */

export interface Place {
  stepId: string;
  /** The note (1-based); null for a bare `#<stepId>` (its first note, if any). */
  note: number | null;
}

/**
 * `#c-C1/7` → step c-C1, note 7; `#c-C1` → step c-C1. Anything that is not a
 * known step (`#diff`, `#file-…`, `#ref=…`, `#token=…`) is not a place.
 */
export function parsePlace(hash: string, stepIds: readonly string[]): Place | null {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!raw) return null;
  const m = /^(.+?)(?:\/(\d+))?$/.exec(decodeURIComponentSafe(raw));
  if (!m || !stepIds.includes(m[1]!)) return null;
  const n = m[2] === undefined ? null : Number(m[2]);
  return { stepId: m[1]!, note: n !== null && n >= 1 ? n : null };
}

/** The address fragment for a place. */
export function placeHash(stepId: string, note: number | null): string {
  return note && note >= 1 ? `#${stepId}/${note}` : `#${stepId}`;
}

export const placeKey = (basePath: string) => `himyc-place:${basePath}`;

/** The place last read in this tab, if it is still a step of the story. */
export function storedPlace(basePath: string, stepIds: readonly string[]): Place | null {
  try {
    return parsePlace(sessionStorage.getItem(placeKey(basePath)) ?? "", stepIds);
  } catch {
    return null;
  }
}

export function storePlace(basePath: string, place: Place) {
  try {
    sessionStorage.setItem(placeKey(basePath), placeHash(place.stepId, place.note).slice(1));
  } catch {}
}

/**
 * Writes the place into the address without a history entry. The router's
 * own entry state is kept (Back from the Diff page relies on it).
 */
export function writePlace(place: Place, storyAddress: string) {
  const hash = placeHash(place.stepId, place.note);
  if (location.hash === hash) return;
  // a late move must not land on another page's address: `d` changes it to the
  // Diff page (or, offline, to `#diff`) before React runs this step's last effects
  if (
    `${location.pathname}${location.search}` !== storyAddress ||
    location.hash.startsWith("#diff")
  )
    return;
  try {
    history.replaceState(history.state, "", `${location.pathname}${location.search}${hash}`);
  } catch {}
}

function decodeURIComponentSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
