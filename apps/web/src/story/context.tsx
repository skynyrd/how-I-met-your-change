import { createContext, useContext } from "react";
import type { StoryModel } from "../data/model";

export interface StoryActions {
  model: StoryModel;
  previewRef(refId: string | null): void;
  focusRef(refId: string): void;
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
