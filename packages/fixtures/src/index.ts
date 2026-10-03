// @himyc/fixtures — test fixtures and fixture builders (Epic 03 / Epic 14).
import { fileURLToPath } from "node:url";

export { type FileSpec, FixtureRepo } from "./git-repo";
export { partialVariant, STORY_BUILDERS } from "./stories";
export { type FixtureStory, StoryKit } from "./story-kit";

/** A fake `claude` executable that answers every pipeline stage with valid JSON (tests only). */
export const SMART_FAKE_CLAUDE = fileURLToPath(
  new URL("../bin/smart-fake-claude.mjs", import.meta.url),
);
