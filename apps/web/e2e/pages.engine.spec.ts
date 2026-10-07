import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { type APIRequestContext, expect, test } from "@playwright/test";
import { ENGINE_TOKEN } from "./engine-env";

// Exported pages in watched folders (Epic 16 D16.7) against the real engine.
// Other engine tests share its settings: this one watches only its own folder
// and stops watching it at the end.

const auth = { Authorization: `Bearer ${ENGINE_TOKEN}` };

function makeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "himyc-pages-repo-"));
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=E2E", "-c", "user.email=e2e@example.com", ...args], {
      cwd: dir,
    });
  git("init", "-q");
  writeFileSync(join(dir, "a.ts"), "export const a = 1;\n");
  git("add", ".");
  git("commit", "-qm", "base");
  writeFileSync(join(dir, "a.ts"), "export const a = Number(process.env.A ?? 1);\n");
  git("commit", "-qam", "Read a from the environment");
  return dir;
}

async function tellStory(request: APIRequestContext, input: string): Promise<string> {
  const res = await request.post("/api/stories", { headers: auth, data: { input, consent: true } });
  const { jobId } = (await res.json()) as { jobId: string };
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

test("a watched folder's exported pages are listed and open in the browser", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const repo = makeRepo();
  const id = await tellStory(request, repo);
  const html = await (
    await request.get(`/api/stories/${id}/export?format=html`, { headers: auth })
  ).text();
  const folder = mkdtempSync(join(tmpdir(), "himyc-pages-"));
  writeFileSync(join(folder, `${basename(repo)}-story.html`), html);
  writeFileSync(join(folder, "notes.html"), "<!doctype html><title>notes</title>");

  try {
    // watch it on the Settings page
    await page.goto(`/settings#token=${ENGINE_TOKEN}`);
    const card = page.getByRole("region", { name: "Exported pages" });
    await card.getByLabel("Watch a folder").fill(join(folder, "missing"));
    await card.getByRole("button", { name: "Watch", exact: true }).click();
    await expect(card.getByRole("alert")).toHaveText(`No folder at ${join(folder, "missing")}`);
    await card.getByLabel("Watch a folder").fill("");

    // … or, without typing, browse to it: from the root, one folder at a time
    await card.getByRole("button", { name: "Browse…" }).click();
    const picker = page.getByRole("dialog", { name: "Choose a folder to watch" });
    const path = picker.getByRole("navigation", { name: "Path" });
    const here = path.locator("[aria-current='location']");
    await expect(here).toBeVisible();
    if ((await here.textContent()) !== "/")
      await path.getByRole("button", { name: "/", exact: true }).click();
    await expect(here).toHaveText("/");
    for (const part of folder.split("/").filter(Boolean)) {
      await picker
        .getByRole("list", { name: "Folders" })
        .getByRole("button", { name: part, exact: true })
        .click();
      await expect(here).toHaveText(part);
    }
    await picker.getByRole("button", { name: `Watch ${basename(folder)}` }).click();
    await expect(picker).toHaveCount(0);
    const watched = card.getByRole("list", { name: "Watched folders" });
    await expect(watched.getByRole("listitem").filter({ hasText: folder })).toHaveCount(1);
    await expect(card.getByRole("alert")).toHaveCount(0);
    await expect(page.getByRole("status").first()).toHaveText(
      "Saved. The home page lists the pages in these folders.",
    );
    // the picker opens where it was left, and knows the folder is watched
    await card.getByRole("button", { name: "Browse…" }).click();
    await expect(
      picker.getByRole("button", { name: `${basename(folder)} is watched` }),
    ).toBeDisabled();
    await picker.getByRole("button", { name: "Cancel" }).click();
    await expect(picker).toHaveCount(0);

    // the home page lists the page (not the other .html file)
    await page.goto(`/#token=${ENGINE_TOKEN}`);
    const pages = page.getByRole("region", { name: /Exported pages/ });
    const listed = pages.getByRole("listitem").filter({ hasText: `${basename(repo)}-story.html` });
    await expect(listed).toHaveCount(1);
    await expect(pages.getByRole("listitem").filter({ hasText: "notes.html" })).toHaveCount(0);
    await expect(listed).toContainText(basename(repo));
    await expect(listed).toContainText("Exported today");
    await expect(listed).toContainText(`in ${basename(folder)}`);
    // the same story is in the library
    await expect(listed.getByRole("link", { name: "In your library" })).toHaveAttribute(
      "href",
      `/s/${id}`,
    );

    const { violations } = await new AxeBuilder({ page })
      .include("section[aria-labelledby='pages']")
      .withTags(["wcag2a", "wcag2aa"])
      .analyze();
    expect(violations).toEqual([]);

    // the headline opens the file in the default browser; the engine does it (here: not)
    const opened: string[] = [];
    await page.route("**/api/pages/*/open", (route) => {
      opened.push(route.request().url());
      return route.fulfill({ status: 204 });
    });
    await listed.getByRole("button").click();
    await expect(listed.getByRole("status")).toHaveText("Opened in your browser.");
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatch(/\/api\/pages\/[0-9a-f]{16}\/open$/);

    // a page gone since it was listed: said, and the list is read again
    await page.unroute("**/api/pages/*/open");
    await page.route("**/api/pages/*/open", (route) =>
      route.fulfill({
        status: 404,
        json: { code: "NOT_FOUND", message: "This page was moved, changed or deleted" },
      }),
    );
    await listed.getByRole("button").click();
    await expect(pages.getByRole("status").first()).toContainText("was moved, changed or deleted.");

    // stop watching it
    await page.goto(`/settings#token=${ENGINE_TOKEN}`);
    await page.getByRole("button", { name: `Stop watching ${folder}` }).click();
    await expect(page.getByRole("list", { name: "Watched folders" })).toHaveCount(0);
  } finally {
    const res = await request.get("/api/settings", { headers: auth });
    const { exportFolders } = (await res.json()) as { exportFolders: string[] };
    await request.put("/api/settings", {
      headers: auth,
      data: { exportFolders: exportFolders.filter((f) => f !== folder) },
    });
  }
});
