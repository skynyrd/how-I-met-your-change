import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChangeStory } from "@himyc/schema";
import { expect, test } from "@playwright/test";
import { ENGINE_TOKEN } from "./engine-env";

/** A repository whose last commit changes one file in two separate places (two hunks). */
function makeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "himyc-e2e-models-"));
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=E2E", "-c", "user.email=e2e@example.com", ...args], {
      cwd: dir,
    });
  const lines = Array.from({ length: 30 }, (_, i) => `export const v${i} = ${i};`);
  git("init", "-q");
  writeFileSync(join(dir, "values.ts"), `${lines.join("\n")}\n`);
  git("add", ".");
  git("commit", "-qm", "base");
  lines[1] = "export const v1 = Number(process.env.V1 ?? 1);";
  lines[27] = "export const v27 = Number(process.env.V27 ?? 27);";
  writeFileSync(join(dir, "values.ts"), `${lines.join("\n")}\n`);
  git("commit", "-qam", "Read two values from the environment");
  return dir;
}

test("models are named with their version: picker, progress, doctor", async ({ page }) => {
  const repo = makeRepo();
  await page.goto(`/new#token=${ENGINE_TOKEN}`);
  await page.getByRole("textbox", { name: "Folder" }).fill(repo);
  await page.getByRole("button", { name: "Open" }).click(); // a repository opens at its history
  await page
    .getByRole("list", { name: "Commits" })
    .getByRole("button", { name: /Read two values/ })
    .click();

  // the picker names the default and every alias by the version it resolves to
  const main = page.getByLabel("Analysis and writing: model");
  await expect(main.locator("option").first()).toHaveText("Default · Opus 5.5");
  await expect(main.locator('option[value="opus"]')).toHaveText("Opus 5.5 · always the latest");
  // a pinned version shows its exact id, so it never looks like an alias
  await expect(main.locator('option[value="claude-sonnet-5-5"]')).toHaveText(
    "Sonnet 5.5 — claude-sonnet-5-5",
  );
  // both groups in one order: Opus, Sonnet, Haiku, Fable
  expect(await main.locator("optgroup").nth(0).locator("option").allTextContents()).toEqual([
    "Opus 5.5 · always the latest",
    "Sonnet 5.5 · always the latest",
    "Haiku 4.5 · always the latest",
    "Fable 5.1 · always the latest",
  ]);
  expect(
    await main
      .locator("optgroup")
      .nth(1)
      .locator("option")
      .evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value)),
  ).toEqual([
    "claude-opus-5-5",
    "claude-sonnet-5-5",
    "claude-haiku-4-5-20251001",
    "claude-fable-5-1",
  ]);
  await expect(page.getByLabel("Sorting the changes: model").locator("option").first()).toHaveText(
    "Default · Haiku 4.5",
  );

  await page.getByRole("button", { name: "Tell the story →" }).first().click();
  await page
    .getByRole("region", { name: "Before anything is sent" })
    .getByRole("button", { name: "Send and tell the story" })
    .click();
  // beside the progress: the models chosen, the call answering now, and the calls so far
  const models = page.getByRole("complementary", { name: "Models" });
  await expect(models).toContainText("Chosen for this story");
  await expect(models).toContainText(/Analysis and writing\s*Opus 5\.5/);
  await expect(models).toContainText(/Sorting the changes\s*Haiku 4\.5/);
  await expect(models.getByText(/^Sorting the changes, batch 1$/)).toBeVisible();
  await expect(models).toContainText(/Calls so far · \d+/, { timeout: 15_000 });
  // while it runs, each stage says which model answers it
  const progress = page.getByRole("list", { name: "Progress" });
  await expect(progress).toContainText(/(with|done by) Haiku 4\.5/);
  await expect(progress).toContainText(/(with|done by) Opus 5\.5/);

  await expect(page).toHaveURL(/\/s\/[0-9a-f]{16}$/, { timeout: 30_000 });
  const id = page.url().split("/s/")[1]!;
  const res = await page.request.get(`/api/stories/${id}`, {
    headers: { authorization: `Bearer ${ENGINE_TOKEN}` },
  });
  const { story } = (await res.json()) as { story: ChangeStory };
  // a clean story: every hunk of the step has a walkthrough note, no length warnings
  expect(story.status).toBe("complete");
  expect(story.warnings).toEqual([]);
  const [concept] = story.concepts;
  expect(concept!.unitIds).toHaveLength(2);
  expect(
    concept!.presentation.annotations?.map((a) => a.at.split(".").slice(0, 2).join(".")),
  ).toEqual(["F1.H1", "F1.H2"]);
  expect(story.provenance.stages.find((s) => s.name.startsWith("present"))?.servedModel).toBe(
    "claude-opus-5-5",
  );

  await page.goto("/doctor");
  const calls = page.getByRole("table");
  await expect(calls).toContainText("Opus 5.5");
  await expect(calls).toContainText("Haiku 4.5");
});
