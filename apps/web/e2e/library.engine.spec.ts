import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { THEMES } from "../src/design/themes";
import { ENGINE_TOKEN } from "./engine-env";

// The library against the real engine (with the fake `claude`). Other engine
// tests share its data directory and run at the same time, so everything here
// is scoped to repositories this file creates (their folder names are unique).

/** A repository with three commits, so two of them can each be a story. */
function makeRepo(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=E2E", "-c", "user.email=e2e@example.com", ...args], {
      cwd: dir,
    });
  git("init", "-q");
  writeFileSync(join(dir, "a.ts"), "export const a = 1;\n");
  git("add", ".");
  git("commit", "-qm", "base");
  writeFileSync(
    join(dir, "a.ts"),
    "export function readA(env = process.env) {\n  return Number(env.A ?? 1);\n}\n",
  );
  git("commit", "-qam", "Make a configurable");
  writeFileSync(
    join(dir, "a.ts"),
    "export function readA(env = process.env) {\n  return Number(env.A ?? 2);\n}\n",
  );
  git("commit", "-qam", "Default a to 2");
  return dir;
}

const auth = { Authorization: `Bearer ${ENGINE_TOKEN}` };

async function tell(request: APIRequestContext, input: string, consent = true): Promise<string> {
  const res = await request.post("/api/stories", { headers: auth, data: { input, consent } });
  expect(res.status()).toBe(202);
  return ((await res.json()) as { jobId: string }).jobId;
}

async function storyOf(request: APIRequestContext, jobId: string): Promise<string> {
  let job: { status: string; storyId?: string } = { status: "preparing" };
  await expect
    .poll(
      async () => {
        job = await (await request.get(`/api/jobs/${jobId}`, { headers: auth })).json();
        return job.status;
      },
      { timeout: 60_000 },
    )
    .toBe("done");
  return job.storyId!;
}

const withToken = (page: Page, path = "/") => page.goto(`${path}#token=${ENGINE_TOKEN}`);

test("the library: cards per repository, filters, delete, and a story in progress", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const a = makeRepo("himyc-lib-a-");
  const b = makeRepo("himyc-lib-b-");
  const c = makeRepo("himyc-lib-c-");
  const [nameA, nameB] = [basename(a), basename(b)];
  // five stories: enough for the library to offer filters
  const jobs = await Promise.all(
    [a, `${a}@HEAD~1`, b, `${b}@HEAD~1`, `${c}@HEAD~1`].map((input) => tell(request, input)),
  );
  const ids = await Promise.all(jobs.map((j) => storyOf(request, j)));

  await withToken(page);
  const library = page.getByRole("region", { name: /Your stories/ });
  const cardsOf = (name: string) => library.getByRole("listitem").filter({ hasText: name });
  await expect(cardsOf(nameA)).toHaveCount(2);

  // a card: repository badge (full path in its tooltip), the commit, status, models, counts
  const card = cardsOf(nameA).first();
  await expect(card.getByTitle(a, { exact: true })).toHaveText(new RegExp(nameA));
  await expect(card).toContainText(/commit [0-9a-f]{7}/);
  await expect(card).toContainText("Complete");
  await expect(card).toContainText(/Opus/);
  await expect(card).toContainText(/\d+ files?/);
  await expect(card).toContainText(/\d+ steps?/);
  await expect(card).toContainText("Told today");
  await expect(card.getByRole("link")).toHaveCount(1);

  // filter by repository: buttons, or a menu when there are many repositories
  const filters = page.getByRole("search", { name: "Filter your stories" });
  const select = filters.getByRole("combobox");
  if (await select.count()) await select.selectOption(nameB);
  else await filters.getByRole("button", { name: new RegExp(`^${nameB}`) }).click();
  await expect(page).toHaveURL(new RegExp(`[?&]repo=${nameB}`));
  await expect(library.getByRole("listitem")).toHaveCount(2);
  await expect(cardsOf(nameA)).toHaveCount(0);
  await page.reload(); // the filter is kept in the address
  await expect(library.getByRole("listitem")).toHaveCount(2);

  // … and by headline
  await filters.getByLabel("Filter headlines").fill("no such words");
  await expect(library).toContainText("No stories match “no such words”");
  await library.getByRole("button", { name: "Show all stories" }).click();
  await expect(cardsOf(nameA)).toHaveCount(2);
  // the button went away with the empty state: focus lands on the list's heading
  await expect(library.getByRole("heading", { name: /Your stories/ })).toBeFocused();

  // delete one story of repository A: confirm first
  const doomed = cardsOf(nameA).first();
  const href = await doomed.getByRole("link").getAttribute("href");
  await doomed.hover();
  await doomed.getByRole("button", { name: "Delete" }).click();
  const confirm = doomed.getByRole("group", { name: /Delete this story/ });
  await confirm.getByRole("button", { name: "Keep" }).click();
  await expect(cardsOf(nameA)).toHaveCount(2);
  await doomed.hover();
  await doomed.getByRole("button", { name: "Delete" }).click();
  await confirm.getByRole("button", { name: "Delete" }).click();
  await expect(cardsOf(nameA)).toHaveCount(1);
  await expect(library.getByRole("status")).toContainText("Deleted");
  const deletedId = href!.split("/").pop()!;
  expect(ids).toContain(deletedId);
  expect((await request.get(`/api/stories/${deletedId}`, { headers: auth })).status()).toBe(404);
  await page.reload();
  await expect(cardsOf(nameA)).toHaveCount(1);

  // a story waiting for consent shows as a card that leads back to it
  // (a repository never consented to: the run waits for the go-ahead)
  const d = makeRepo("himyc-lib-d-");
  const nameD = basename(d);
  const waiting = await tell(request, d, false);
  await expect
    .poll(
      async () =>
        (await (await request.get(`/api/jobs/${waiting}`, { headers: auth })).json()).status,
    )
    .toBe("needs-consent");
  await page.reload();
  const pending = library.getByRole("listitem").filter({ hasText: "Waiting for your OK" });
  await expect(pending.filter({ hasText: nameD })).toHaveCount(1);
  await expect(pending.filter({ hasText: nameD }).getByRole("link")).toHaveAttribute(
    "href",
    `/run/${waiting}`,
  );
  await pending.filter({ hasText: nameD }).getByRole("link").click();
  await expect(page.getByRole("region", { name: "Before anything is sent" })).toBeVisible();

  // once it is told, its card turns into the finished story without a reload
  await page.goBack();
  const told = cardsOf(nameD);
  await expect(told).toContainText("Waiting for your OK");
  const ok = await request.post(`/api/jobs/${waiting}/consent`, {
    headers: auth,
    data: { accept: true },
  });
  expect(ok.status()).toBeLessThan(300);
  await expect(told).toContainText("Complete", { timeout: 60_000 });
  await expect(told.getByRole("link")).toHaveAttribute("href", /^\/s\//);
});

test("the library on a phone: long repository names stay inside the screen", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  // more than six repositories (the filter becomes a menu), one with a long folder name
  const long = makeRepo("himyc-lib-a-repository-folder-name-far-too-long-for-a-phone-screen-");
  await Promise.all(
    [long, `${long}@HEAD~1`, ...[1, 2, 3, 4, 5, 6].map(() => makeRepo("himyc-lib-phone-"))].map(
      async (input) => storyOf(request, await tell(request, input)),
    ),
  );
  await page.setViewportSize({ width: 360, height: 780 });
  await withToken(page);
  await expect(
    page.getByRole("search", { name: "Filter your stories" }).getByRole("combobox"),
  ).toBeVisible();
  const card = page
    .getByRole("region", { name: /Your stories/ })
    .getByRole("listitem")
    .filter({ hasText: "far-too-long" })
    .first();
  await expect(card).toBeVisible();
  await expect(page.getByRole("search", { name: "Filter your stories" })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - 360);
  expect(overflow).toBeLessThanOrEqual(0);
  const box = await card.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(360);
});

test("the library stays readable in every theme", async ({ page, request }) => {
  test.setTimeout(120_000);
  const repo = makeRepo("himyc-lib-theme-");
  await storyOf(request, await tell(request, repo));
  await withToken(page);
  for (const t of THEMES) {
    await page.evaluate((id) => localStorage.setItem("himyc-theme", id), t.id);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", t.id);
    await expect(
      page
        .getByRole("region", { name: /Your stories/ })
        .getByRole("listitem")
        .first(),
    ).toBeVisible();
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    const serious = violations
      .filter((v) => v.impact === "serious" || v.impact === "critical")
      .map((v) => `${t.id} ${v.id}: ${v.nodes.length} e.g. ${v.nodes[0]?.target.join(" ")}`);
    expect(serious).toEqual([]);
  }
});

/** One commit of 60 files × 140 lines: above the size limit, so its run stops (and fails). */
function bigRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "himyc-lib-big-"));
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=E2E", "-c", "user.email=e2e@example.com", ...args], {
      cwd: dir,
    });
  git("init", "-q");
  writeFileSync(join(dir, "README.md"), "big\n");
  git("add", ".");
  git("commit", "-qm", "base");
  for (let f = 0; f < 60; f++)
    writeFileSync(
      join(dir, `Service${f}.kt`),
      `${Array.from({ length: 140 }, (_, i) => `                val v${i} = load("${f}-${i}")`).join("\n")}\n`,
    );
  git("add", ".");
  git("commit", "-qm", "Add sixty services");
  return dir;
}

test("a run stopped for its size is a card with its repository, change and models that waits for your OK, and can be dismissed", async ({
  page,
  request,
}) => {
  test.setTimeout(60_000);
  const repo = bigRepo();
  const res = await request.post("/api/stories", {
    headers: auth,
    data: { input: repo, consent: true },
  });
  const { jobId } = (await res.json()) as { jobId: string };
  await expect
    .poll(
      async () =>
        (await (await request.get(`/api/jobs/${jobId}`, { headers: auth })).json()).status,
    )
    .toBe("failed");
  await withToken(page);
  const card = page
    .getByRole("region", { name: /Your stories/ })
    .getByRole("listitem")
    .filter({ hasText: basename(repo) });
  // stopped before any model read it: a decision to make, not a failure
  await expect(card).toContainText("Waiting for your OK");
  await expect(card).not.toContainText("Failed");
  await expect(card).toContainText("Open it to tell it anyway or pick a smaller range.");
  await expect(card.getByTitle(repo, { exact: true })).toHaveText(new RegExp(basename(repo)));
  await expect(card).toContainText(/commit [0-9a-f]{7}/);
  await expect(card).toContainText("Opus 5.5");
  await expect(card).toContainText("Haiku 4.5");
  await card.getByRole("button", { name: "Dismiss" }).click();
  await expect(card).toHaveCount(0);
  expect((await request.get(`/api/jobs/${jobId}`, { headers: auth })).status()).toBe(404);
  await page.reload();
  await expect(
    page
      .getByRole("region", { name: /Your stories/ })
      .getByRole("listitem")
      .filter({ hasText: basename(repo) }),
  ).toHaveCount(0);
});

test("a link from an earlier launch says how to get a fresh one", async ({ page }) => {
  await page.goto("/#token=from-an-earlier-launch");
  await expect(page.getByRole("region", { name: "Your stories" }).getByRole("alert")).toContainText(
    "pnpm himyc open",
  );
});
