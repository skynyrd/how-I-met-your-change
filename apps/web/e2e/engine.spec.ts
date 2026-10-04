import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { ENGINE_TOKEN } from "./engine-env";

/** A two-commit repository: one real change and a lockfile bump. */
function makeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "himyc-e2e-repo-"));
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=E2E", "-c", "user.email=e2e@example.com", ...args], {
      cwd: dir,
    });
  git("init", "-q");
  writeFileSync(join(dir, "a.ts"), "export const a = 1;\n");
  writeFileSync(join(dir, "yarn.lock"), "x\n");
  git("add", ".");
  git("commit", "-qm", "base");
  writeFileSync(
    join(dir, "a.ts"),
    "export function readA(env = process.env) {\n  return Number(env.A ?? 1);\n}\n\nexport const a = readA();\n",
  );
  writeFileSync(join(dir, "yarn.lock"), "y\n");
  git("commit", "-qam", "Make a configurable");
  return dir;
}

const withToken = (page: Page, path = "/") => page.goto(`${path}#token=${ENGINE_TOKEN}`);

test("without the launch token the reader asks for himyc's link", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Start one from a terminal")).toBeVisible();
  await page.goto("/s/0123456789abcdef");
  await expect(page.getByText("Open stories through the link himyc prints.")).toBeVisible();
});

test("tell a story from the browser: consent, progress, then the story", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  const repo = makeRepo();
  await withToken(page);
  await expect(page).toHaveURL(/\/$/); // the token leaves the address bar
  await page.getByLabel(/A pull request or commit URL/).fill(repo);
  await page.getByRole("button", { name: /Tell the story/ }).click();

  const consent = page.getByRole("region", { name: "Before anything is sent" });
  await expect(consent).toBeVisible();
  await expect(consent).toContainText("1 generated, lock, vendored or binary file");
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual(
    [],
  );
  await consent.getByRole("button", { name: "Send and tell the story" }).click();

  const progress = page.getByRole("list", { name: "Progress" });
  await expect(progress.locator('li[data-state="current"]').first()).toBeVisible();

  await expect(page).toHaveURL(/\/s\/[0-9a-f]{16}$/, { timeout: 30_000 });
  await expect(page.locator("main[data-kind='problem']")).toBeVisible();
  await page
    .getByRole("navigation", { name: "Steps" })
    .getByRole("button", { name: /Other changes/ })
    .click();
  await expect(page.locator("#other")).toContainText("yarn.lock");

  await page.reload(); // the token survives a reload of this tab
  await expect(page.locator("main[data-kind='other']")).toBeVisible();

  // ask about a step, with a chosen model; the answer streams in under the step
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button").nth(2).click();
  await page.getByRole("button", { name: "Ask about this note →" }).click();
  // the note being asked about is quoted as plain words, without its markup
  const about = page.getByText(/^About note 1:/);
  await expect(about).toContainText("a.ts");
  await expect(about).not.toContainText("`");
  await page.getByLabel("Model for answers").selectOption("claude-haiku-4-5-20251001");
  await page.getByLabel(/Your question about note 1/).fill("Why read A from the environment?");
  await page.getByRole("button", { name: "Ask ↵" }).click();
  const thread = page.getByRole("list", { name: "Questions and answers" });
  await expect(thread).toContainText("Fake answer to “Why read A from the environment?”");
  await expect(thread).toContainText("Haiku 4.5"); // the model that answered, by name
  await page.reload(); // answers are kept with the story
  await expect(page.getByRole("list", { name: "Questions and answers" })).toContainText(
    "Fake answer",
  );
  await page.getByRole("link", { name: "Diff" }).click();
  await expect(page.getByRole("navigation", { name: "Changed files" })).toContainText("a.ts");

  await page.goto("/");
  const card = page
    .getByRole("region", { name: /Your stories/ })
    .getByRole("listitem")
    .filter({ hasText: basename(repo) });
  await expect(card).toContainText(/commit [0-9a-f]{7}/); // HEAD, resolved
  expect(errors).toEqual([]);
});

test("declining consent sends nothing", async ({ page }) => {
  const repo = makeRepo();
  await withToken(page);
  await page.getByLabel(/A pull request or commit URL/).fill(repo);
  await page.getByRole("button", { name: /Tell the story/ }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("The story could not be told");
  await expect(alert).toContainText("Nothing was sent.");
});

test("a bad input is explained", async ({ page }) => {
  await withToken(page);
  await page.getByLabel(/A pull request or commit URL/).fill("/definitely/not/a/repo");
  await page.getByRole("button", { name: /Tell the story/ }).click();
  await expect(page.getByRole("alert")).toContainText("The story could not be told");
});
