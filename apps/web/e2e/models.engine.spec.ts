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

test("one set of models in Settings, named with their version, never Haiku", async ({ page }) => {
  await page.goto(`/settings#token=${ENGINE_TOKEN}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Models and stories");
  const main = page.getByLabel("Analysis and writing: model");
  await expect(main.locator("option").first()).toHaveText("Default · Opus 5.5");
  await expect(main.locator('option[value="opus"]')).toHaveText("Opus 5.5 · always the latest");
  // a pinned version shows its exact id, so it never looks like an alias
  await expect(main.locator('option[value="claude-sonnet-5-5"]')).toHaveText(
    "Sonnet 5.5 — claude-sonnet-5-5",
  );
  expect(await main.locator("optgroup").nth(0).locator("option").allTextContents()).toEqual([
    "Opus 5.5 · always the latest",
    "Sonnet 5.5 · always the latest",
    "Fable 5.1 · always the latest",
  ]);
  for (const group of ["Analysis and writing", "Sorting the changes", "Answering questions"])
    await expect(page.getByLabel(`${group}: model`)).not.toContainText("Haiku");
  // sorting and questions follow the analysis model unless chosen
  await expect(page.getByLabel("Sorting the changes: model").locator("option").first()).toHaveText(
    "Same as analysis · Opus 5.5",
  );
  // a change is saved at once (answered here without touching the shared engine's settings)
  let saved: unknown;
  await page.route("**/api/settings", async (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    saved = route.request().postDataJSON();
    await route.fulfill({
      json: {
        models: { light: { model: "sonnet" } },
        explainTests: false,
        exportFolders: [],
        effective: {
          main: { model: "opus", label: "Opus 5.5" },
          light: { model: "sonnet", label: "Sonnet 5.5" },
          questions: { model: "opus", label: "Opus 5.5" },
        },
      },
    });
  });
  await page.getByLabel("Sorting the changes: model").selectOption("sonnet");
  await expect(page.getByRole("status")).toHaveText("Saved. The next story uses these models.");
  expect(saved).toEqual({ models: { light: { model: "sonnet" } } });
});

test("Explain the tests is off by default and saved at once", async ({ page }) => {
  await page.goto(`/settings#token=${ENGINE_TOKEN}`);
  const toggle = page.getByRole("switch", { name: "Explain the tests" });
  await expect(toggle).not.toBeChecked();
  let saved: unknown;
  await page.route("**/api/settings", async (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    saved = route.request().postDataJSON();
    const current = await (await route.fetch({ method: "GET" })).json();
    await route.fulfill({ json: { ...current, explainTests: true } });
  });
  await toggle.click();
  await expect(page.getByRole("status")).toHaveText("Saved. The next story uses this.");
  await expect(toggle).toBeChecked();
  expect(saved).toEqual({ explainTests: true });
});

test("a story says the models from Settings, and the run shows them", async ({ page }) => {
  const repo = makeRepo();
  await page.goto(`/new#token=${ENGINE_TOKEN}`);
  await page.getByRole("textbox", { name: "Folder" }).fill(repo);
  await page.getByRole("button", { name: "Open" }).click(); // a repository opens at its history
  await page
    .getByRole("list", { name: "Commits" })
    .getByRole("button", { name: /Read two values/ })
    .click();
  // no per-story picker: the line says what Settings chose, with a link there
  await expect(page.getByLabel("Analysis and writing: model")).toHaveCount(0);
  await expect(
    page
      .getByRole("region", { name: /Tell the story/ })
      .getByText("Opus 5.5 · default effort for the analysis, writing and sorting"),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Change in Settings" })).toHaveAttribute(
    "href",
    "/settings",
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
  await expect(models).toContainText(/Sorting the changes\s*Opus 5\.5/);
  await expect(models).not.toContainText("Haiku");
  await expect(models.getByText(/^Sorting the changes, batch 1$/)).toBeVisible();
  await expect(models).toContainText(/Calls so far · \d+/, { timeout: 15_000 });
  // while it runs, each stage says which model answers it
  const progress = page.getByRole("list", { name: "Progress" });
  await expect(progress).toContainText(/(with|done by) Opus 5\.5/);
  await expect(progress).not.toContainText("Haiku");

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
});
