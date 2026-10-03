import { createContext, useContext } from "react";
import type { StoryModel } from "../data/model";

export interface StoryActions {
  model: StoryModel;
  /** Hovering a reference previews it on the stage. */
  previewRef(refId: string | null): void;
  /** Clicking a reference focuses it (scrolls the stage to it). */
  focusRef(refId: string): void;
  /** Open Diff mode at a reference. */
  openInDiff(refId: string): void;
  goToConcept(conceptId: string): void;
  previewedRef: string | null;
}

export const StoryContext = createContext<StoryActions | null>(null);

export function useStory(): StoryActions {
  const ctx = useContext(StoryContext);
  if (!ctx) throw new Error("useStory outside StoryContext");
  return ctx;
}
