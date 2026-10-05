import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { ENGINE_TOKEN } from "./engine-env";

// Starting, running and finding stories against the real engine (fake `claude`).
// Other engine tests share the data directory: everything here uses its own
// repositories (unique folder names).

/** The repositories this worker made, removed once its tests are done. */
const made: string[] = [];
test.afterAll(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function repoAt(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  made.push(dir);
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=E2E", "-c", "user.email=e2e@example.com", ...args], {
      cwd: dir,
      encoding: "utf8",
    });
  git("init", "-q", "-b", "main");
  const write = (files: Record<string, string>) => {
    for (const [p, c] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, p)), { recursive: true });
      writeFileSync(join(dir, p), c);
    }
  };
  const commit = (message: string, files: Record<string, string>) => {
    write(files);
    git("add", ".");
    git("commit", "-qm", message);
    return git("rev-parse", "HEAD").trim();
  };
  return { dir, git, commit };
}

/** One commit of 60 Kotlin services, 140 lines each, 16 spaces deep: 8,400 lines. */
function bigKotlinRepo(): string {
  const r = repoAt("himyc-flows-big-");
  r.commit("base", { "README.md": "bovi\n" });
  const files: Record<string, string> = {};
  for (let f = 0; f < 60; f++)
    files[`services/orders/src/main/kotlin/bovi/orders/OrderService${f}.kt`] = [
      `package bovi.orders.s${f}`,
      "",
      `class OrderService${f}(private val repository: OrderRepository) {`,
      "    fun total(orderId: String, tenantId: String): Int {",
      ...Array.from(
        { length: 134 },
        (_, i) =>
          `                val value${i} = repository.findOrderLine(orderId = "o-${f}-${i}", tenant = tenantId).quantity * ${i + 1}`,
      ),
      "    }",
      "}",
      "",
    ].join("\n");
  r.commit("Split order totals into per-tenant services", files);
  return r.dir;
}

/** A small change across a few files (a handful of model calls). */
function smallRepo(prefix: string): string {
  const r = repoAt(prefix);
  r.commit("base", { "src/a.ts": "export const a = 1;\n", "src/b.ts": "export const b = 1;\n" });
  r.commit("Read a and b from the environment", {
    "src/a.ts": "export function readA(env = process.env) {\n  return Number(env.A ?? 1);\n}\n",
    "src/b.ts": "export function readB(env = process.env) {\n  return Number(env.B ?? 1);\n}\n",
  });
  return r.dir;
}

const auth = { Authorization: `Bearer ${ENGINE_TOKEN}` };
const withToken = (page: Page, path = "/") => page.goto(`${path}#token=${ENGINE_TOKEN}`);

async function tell(request: APIRequestContext, input: string): Promise<string> {
  const res = await request.post("/api/stories", { headers: auth, data: { input, consent: true } });
  expect(res.status()).toBe(202);
  const { jobId } = (await res.json()) as { jobId: string };
  await expect
    .poll(
      async () =>
        (
          (await (await request.get(`/api/jobs/${jobId}`, { headers: auth })).json()) as {
            status: string;
          }
        ).status,
      { timeout: 60_000 },
    )
    .toMatch(/done|failed/);
  return jobId;
}

test("a big change: the stop names its size, and 'Tell it anyway' tells it", async ({ page }) => {
  test.setTimeout(150_000);
  const repo = bigKotlinRepo();
  await withToken(page, `/new?path=${encodeURIComponent(repo)}`);
  // a repository opens straight at its history
  await page
    .getByRole("list", { name: "Commits" })
    .getByRole("button", { name: /Split order totals/ })
    .click();
  await page.getByRole("button", { name: "Tell the story →" }).first().click();
  const consent = page.getByRole("region", { name: "Before anything is sent" });
  await expect(consent).toContainText("8,400 changed lines to read");
  // the size is above the limit: the preview says what comes before any model reads it
  await expect(consent).toContainText("More than the 8,000 stories work best with");
  await consent.getByRole("button", { name: "Send and tell the story" }).click();

  const stop = page.getByRole("region", { name: "This change is big" });
  await expect(stop).toContainText(
    "This change has 8,400 story-relevant lines in 60 changes — stories work best below 8,000.",
    { timeout: 30_000 },
  );
  await expect(page.getByRole("alert")).toHaveCount(0); // a decision, not an error
  await expect(stop.getByRole("link", { name: "Pick a smaller range" })).toHaveAttribute(
    "href",
    `/new?path=${encodeURIComponent(repo)}`,
  );
  const before = page.url();
  await stop
    .getByRole("button", { name: "Tell it anyway — takes longer and uses more of your plan" })
    .click();
  await expect(page).not.toHaveURL(before);
  await expect(page).toHaveURL(/\/run\/[0-9a-f-]{36}$/);
  await expect(page).toHaveURL(/\/s\/[0-9a-f]{16}$/, { timeout: 120_000 });
  await expect(page.locator("main[data-kind='problem']")).toBeVisible();
  // the stopped run made way: Back doesn't return to it (the new run replaced it)
});

test("Stop is calm, and 'Try again' starts a new run that finishes", async ({ page }) => {
  test.setTimeout(90_000);
  const repo = smallRepo("himyc-flows-stop-");
  await withToken(page);
  await page.getByLabel(/A pull request or commit URL/).fill(repo);
  await page.getByRole("button", { name: /Tell the story/ }).click();
  await page.getByRole("button", { name: "Send and tell the story" }).click();
  const progress = page.getByRole("list", { name: "Progress" });
  await expect(progress.locator('li[data-state="current"]').first()).toBeVisible();
  // Stop sits next to the overall bar
  const bar = await page.getByRole("progressbar", { name: "Overall progress" }).boundingBox();
  const stopButton = page.getByRole("button", { name: "Stop" });
  const at = await stopButton.boundingBox();
  expect(Math.abs(at!.y + at!.height / 2 - (bar!.y + bar!.height / 2))).toBeLessThan(16);
  await stopButton.click();

  await expect(page.getByRole("heading", { name: "Stopped by you" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.locator('li[data-state="current"]')).toHaveCount(0);
  await expect(page.getByRole("link", { name: "← Your stories" })).toBeVisible();
  const stopped = page.url();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page).not.toHaveURL(stopped);
  await expect(page).toHaveURL(/\/s\/[0-9a-f]{16}$/, { timeout: 60_000 });
});

test("browse: one pick per tab, a live range, and a slim bar that tells the pick", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const r = repoAt("himyc-flows-forty-");
  const shas: string[] = [];
  for (let i = 1; i <= 40; i++)
    shas.push(
      r.commit(
        `Commit ${i}: ${i % 3 ? "tune the step" : "a much longer subject that keeps on going so it wraps on a phone"}`,
        { [`src/step${i % 4}.ts`]: `export const step = ${i};\n` },
      ),
    );
  const name = basename(r.dir);
  await page.setViewportSize({ width: 1280, height: 720 });
  await withToken(page, `/new?path=${encodeURIComponent(r.dir)}`);
  const commits = page.getByRole("list", { name: "Commits" }).getByRole("button");
  await expect(commits).toHaveCount(40);

  // a range of one point can't be told, and says why
  await page.getByRole("tab", { name: "A range" }).click();
  await page.getByRole("textbox", { name: "From", exact: true }).fill("main");
  await page.getByRole("textbox", { name: "to", exact: true }).fill("main");
  const step3 = page.getByRole("region", { name: /Tell the story/ });
  await expect(step3.getByRole("button", { name: "Tell the story →" })).toBeDisabled();
  await expect(step3).toContainText("pick two different points");
  await page.getByRole("textbox", { name: "From", exact: true }).fill("HEAD~2");
  await expect(step3.getByRole("button", { name: "Tell the story →" })).toBeEnabled();
  await expect(step3).toContainText(`${name} HEAD~2..main`);

  // the commits tab keeps its own pick: none yet, so no step 3
  await page.getByRole("tab", { name: "A commit" }).click();
  await expect(step3).toHaveCount(0);
  const twentyFirst = commits.nth(20); // the list is newest first: commit 20
  await twentyFirst.scrollIntoViewIfNeeded();
  await twentyFirst.click();
  await expect(twentyFirst).toHaveAttribute("aria-pressed", "true");

  // step 3 is far below: the slim bar carries the pick, the models and the button
  const bar = page.getByRole("complementary", { name: "The change you picked" });
  await expect(bar).toBeVisible();
  await expect(bar).toContainText(`${name}@${shas[19]!.slice(0, 7)}`);
  await expect(bar).toContainText(
    "Opus 5.5 · default effort for the analysis, writing and sorting",
  );
  // the models are never cut short: the pick gives way first, on a phone too
  const clipped = () =>
    bar
      .getByText("Opus 5.5 · default effort for the analysis, writing and sorting")
      .evaluate(
        (el) => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().width < 8,
      );
  expect(await clipped()).toBe(false);
  await page.setViewportSize({ width: 412, height: 800 });
  await expect(bar).toBeVisible();
  expect(await clipped()).toBe(false);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.mouse.wheel(0, 200); // the page is scrolled when the run starts
  await bar.getByRole("button", { name: "Tell the story →" }).click();
  await expect(page).toHaveURL(/\/run\//);
  expect(await page.evaluate(() => scrollY)).toBe(0); // a new page starts at its top
  const consent = page.getByRole("region", { name: "Before anything is sent" });
  await expect(consent).toContainText(
    `${name}@${shas[19]!.slice(0, 7)} · Commit 20: tune the step`,
  );
  await consent.getByRole("button", { name: "Send and tell the story" }).click();
  await expect(page).toHaveURL(/\/s\/[0-9a-f]{16}$/, { timeout: 60_000 });

  // back in the browser, the commit says it has a story
  await withToken(page, `/new?path=${encodeURIComponent(r.dir)}`);
  const told = page
    .getByRole("list", { name: "Commits" })
    .getByRole("listitem")
    .filter({ hasText: "Commit 20:" });
  await expect(told.getByRole("link", { name: /open the story/ })).toHaveText(
    "Told · Open story →",
  );
});

test("dead ends lead somewhere: unknown pages, stories and runs", async ({ page }) => {
  await withToken(page, "/nope");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Nothing here");
  await expect(page.getByRole("link", { name: "← Your stories" })).toHaveAttribute("href", "/");
  await expect(page.getByRole("link", { name: "Browse a repository" })).toHaveAttribute(
    "href",
    "/new",
  );

  await page.goto("/s/0123456789abcdef");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("No story here");
  await expect(page.getByRole("link", { name: "← Your stories" })).toBeVisible();

  await page.goto("/run/00000000-0000-0000-0000-000000000000");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "This run belongs to an earlier launch of himyc.",
  );
  await expect(page.getByText("Finished stories are in your library.")).toBeVisible();
  await expect(page.getByRole("list", { name: "Progress" })).toHaveCount(0);
  await page.getByRole("link", { name: "← Your stories" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("a stale link says so, and never blames Claude Code", async ({ page }) => {
  await page.goto("/#token=from-an-earlier-launch");
  const banner = page.getByRole("banner");
  await expect(banner.getByRole("link", { name: "Reader link expired" })).toBeVisible();
  await expect(banner).not.toContainText("Claude Code");
  await page.goto("/s/0123456789abcdef");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "This page’s link is from an earlier launch of himyc.",
  );
  await expect(page.getByText("pnpm himyc open")).toBeVisible();
});

test("back to the library lands where the reader left it", async ({ page, request }) => {
  test.setTimeout(120_000);
  // enough stories for the library to scroll in a short window
  await Promise.all(
    [1, 2, 3, 4, 5, 6].map((i) => tell(request, smallRepo(`himyc-flows-scroll-${i}-`))),
  );
  await page.setViewportSize({ width: 900, height: 600 });
  await withToken(page);
  const library = page.getByRole("region", { name: /Your stories/ });
  await expect(library.getByRole("listitem").nth(5)).toBeVisible();
  const max = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  const y = Math.min(700, max - 10);
  expect(y).toBeGreaterThan(200);
  await page.evaluate((to) => scrollTo(0, to), y);
  await page.waitForTimeout(150); // the position is kept as the page scrolls
  const scrolled = await page.evaluate(() => scrollY);

  // open a story whose card is on screen
  const links = library.getByRole("link");
  let opened = false;
  for (let i = 0; i < (await links.count()) && !opened; i++) {
    const box = await links.nth(i).boundingBox();
    if (box && box.y > 60 && box.y + box.height < 580) {
      await links.nth(i).click();
      opened = true;
    }
  }
  expect(opened).toBe(true);
  await expect(page).toHaveURL(/\/(s|run)\//);
  await page.goBack();
  await expect(library.getByRole("listitem").first()).toBeVisible();
  await expect
    .poll(async () => Math.abs((await page.evaluate(() => scrollY)) - scrolled))
    .toBeLessThanOrEqual(50);
});
