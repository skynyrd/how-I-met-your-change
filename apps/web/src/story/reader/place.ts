/**
 * The reader's place (step and note), kept in the URL hash (`#c-C1/7`) and in
 * session storage so a reload, the Diff page and the Story link return to it.
 */

export interface Place {
  stepId: string;
  /** The note (1-based); null for a bare `#<stepId>` (its first note, if any). */
  note: number | null;
}

/** `#c-C1/7` is step c-C1, note 7. Hashes that are not a known step id return null. */
export function parsePlace(hash: string, stepIds: readonly string[]): Place | null {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!raw) return null;
  const m = /^(.+?)(?:\/(\d+))?$/.exec(decodeURIComponentSafe(raw));
  if (!m || !stepIds.includes(m[1]!)) return null;
  const n = m[2] === undefined ? null : Number(m[2]);
  return { stepId: m[1]!, note: n !== null && n >= 1 ? n : null };
}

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

/** replaceState, keeping the router's entry state (Back from the Diff page relies on it). */
export function writePlace(place: Place, storyAddress: string) {
  const hash = placeHash(place.stepId, place.note);
  if (location.hash === hash) return;
  // `d` may already have navigated to the Diff page (or `#diff` offline) before
  // this step's last effects run; don't overwrite that address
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
