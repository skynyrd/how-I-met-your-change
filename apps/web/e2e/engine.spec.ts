import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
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
  // the change (resolved to its commit) and the models that will read it come first
  const head = execFileSync("git", ["rev-parse", "--short=7", "HEAD"], {
    cwd: repo,
    encoding: "utf8",
  }).trim();
  // the facts are a two-column table: the term heads its row
  const terms = consent.locator("th");
  await expect(terms.nth(0)).toHaveText("Change");
  await expect(terms.nth(1)).toHaveText("Sent to");
  const rows = consent.locator("td");
  await expect(rows.nth(0)).toContainText(`${basename(repo)}@${head} · Make a configurable`);
  await expect(rows.nth(1)).toContainText("Opus 5.5 for the analysis, writing and sorting");
  // no stage runs while the run waits for the go-ahead
  await expect(page.locator('li[data-state="current"]')).toHaveCount(0);
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual(
    [],
  );
  await consent.getByRole("button", { name: "Send and tell the story" }).click();

  const progress = page.getByRole("list", { name: "Progress" });
  await expect(progress.locator('li[data-state="current"]').first()).toBeVisible();

  await expect(page).toHaveURL(/\/s\/[0-9a-f]{16}$/, { timeout: 30_000 });
  const problem = page.locator("main[data-kind='problem']");
  await expect(problem).toBeVisible();
  // who is affected, then their flow as a list (the narrative prompt asks for both)
  await expect(problem.getByText("Developers who run the code see the old values.")).toBeVisible();
  await expect(
    problem.getByRole("listitem").filter({ hasText: "The app shows the old values." }),
  ).toBeVisible();
  await page
    .getByRole("navigation", { name: "Steps" })
    .getByRole("button", { name: /Other changes/ })
    .click();
  await expect(page.locator("#other")).toContainText("yarn.lock");

  await page.reload(); // the token survives a reload of this tab
  await expect(page.locator("main[data-kind='other']")).toBeVisible();

  // ask about a step; the answer streams in under the step, from the model in Settings
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button").nth(2).click();
  await page.getByRole("button", { name: "Ask about this note →" }).click();
  // the note being asked about is quoted as plain words, without its markup
  const about = page.getByText(/^About note 1:/);
  await expect(about).toContainText("a.ts");
  await expect(about).not.toContainText("`");
  await expect(page.getByLabel("Model for answers")).toHaveCount(0);
  await page.getByLabel(/Your question about note 1/).fill("Why read A from the environment?");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  const thread = page.getByRole("list", { name: "Questions and answers" });
  await expect(thread).toContainText("Fake answer to “Why read A from the environment?”");
  await expect(thread).toContainText("Opus 5.5"); // the model that answered, by name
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

test("declining consent sends nothing, calmly", async ({ page }) => {
  const repo = makeRepo();
  await withToken(page);
  await page.getByLabel(/A pull request or commit URL/).fill(repo);
  await page.getByRole("button", { name: /Tell the story/ }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  // no progress bar flashes between the preview and the calm ending
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Not sent — nothing left this computer" }),
  ).toBeVisible();
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  // nothing went wrong: no alert, and ways on
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Try again" })).toBeEnabled();
  await expect(page.getByRole("link", { name: "Your stories" })).toBeVisible();
  // nothing was agreed to: trying again asks again
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("region", { name: "Before anything is sent" })).toBeVisible();
});

/** The repository `himyc open` started in (the e2e engine runs in apps/web). */
const cwdRepo = () =>
  execFileSync("git", ["rev-parse", "--show-toplevel"], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    encoding: "utf8",
  }).trim();

test("a bad input is explained on the home page, before any run starts", async ({ page }) => {
  await withToken(page);
  const input = page.getByLabel(/A pull request or commit URL/);
  // where bare revisions are read: the repository himyc started in
  const root = cwdRepo();
  await expect(page.getByText(/Revisions and ranges are read in/)).toContainText(
    `${basename(root)} (${root})`,
  );

  await input.fill("/tmp/nope");
  await page.getByRole("button", { name: /Tell the story/ }).click();
  await expect(page.getByRole("alert")).toHaveText("No folder at /tmp/nope");
  await expect(page).toHaveURL(/\/$/); // still home
  await expect(input).toHaveValue("/tmp/nope"); // what was typed is kept
  await input.press("End");
  await input.press("Backspace"); // editing it puts the old message away
  await expect(input).toHaveValue("/tmp/nop");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(input).not.toHaveAttribute("aria-invalid", "true");

  await input.fill("hello world");
  await page.getByRole("button", { name: /Tell the story/ }).click();
  await expect(page.getByRole("alert")).toContainText(
    "“hello world” isn't a GitHub link, a folder or a revision",
  );

  // a folder that isn't a repository leads to browsing it
  const plain = mkdtempSync(join(tmpdir(), "himyc-e2e-plain-"));
  await input.fill(plain);
  await page.getByRole("button", { name: /Tell the story/ }).click();
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("This folder isn't a git repository — browse to pick one");
  await alert.getByRole("link", { name: /Browse from/ }).click();
  await expect(page).toHaveURL(/\/new\?path=/);
  await expect(page.getByRole("textbox", { name: "Folder" })).toHaveValue(plain);
});
