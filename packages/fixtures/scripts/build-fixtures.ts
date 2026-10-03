/**
 * Regenerates packages/fixtures/data/*.json from the story builders.
 *   pnpm fixtures:build
 * The JSON is committed so the web app and tests load it without git.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { formatViolations, validateStory } from "@himyc/schema";
import { partialVariant, STORY_BUILDERS } from "../src/stories";

const out = join(import.meta.dirname, "..", "data");
const builders = { ...STORY_BUILDERS, "retry-idempotency-partial": partialVariant };
const index: { name: string; description: string; headline: string }[] = [];
for (const [name, build] of Object.entries(builders)) {
  const f = await build();
  const violations = validateStory({ ...f.story, status: "complete" }, f.bundle.inventory);
  if (violations.length) {
    console.error(`${name} is invalid:\n${formatViolations(violations)}`);
    process.exit(1);
  }
  writeFileSync(
    join(out, `${name}.json`),
    `${JSON.stringify({ story: f.story, bundle: f.bundle }, null, 1)}\n`,
  );
  index.push({ name, description: f.description, headline: f.story.headline });
  console.log(`✓ ${name}`);
}
writeFileSync(join(out, "index.json"), `${JSON.stringify(index, null, 1)}\n`);
