import { expect, test } from "@playwright/test";
import { ENGINE_TOKEN } from "./engine-env";

// A GitHub repository too big to clone (REPO_TOO_LARGE): the run stops before
// the clone and asks. The GitHub-facing endpoints are answered here, so no
// network is needed; the folder browser is the real engine's.

const JOB = "11111111-1111-4111-8111-111111111111";
const NEXT = "22222222-2222-4222-8222-222222222222";
const SOURCE = { kind: "github-pr", host: "github.com", owner: "o", repo: "huge", number: 12 };

async function stopped(page: import("@playwright/test").Page) {
  await page.route(`**/api/jobs/${JOB}`, (route) =>
    route.fulfill({
      json: {
        id: JOB,
        input: "o/huge#12",
        status: "failed",
        createdAt: new Date().toISOString(),
        source: SOURCE,
        retryable: true,
      },
    }),
  );
  const error = {
    code: "REPO_TOO_LARGE",
    message: "o/huge is 2.3 GB on GitHub. Cloning it can take a long time.",
    hint: "Clone it anyway, or point to a copy you already have on this computer.",
    details: { owner: "o", repo: "huge", sizeKb: 2.3 * 1024 * 1024 },
  };
  await page.route(`**/api/jobs/${JOB}/events`, (route) =>
    route.fulfill({
      contentType: "text/event-stream",
      body: `event: error\ndata: ${JSON.stringify({ type: "error", error })}\n\n`,
    }),
  );
}

test("a repository too big to clone asks; a copy on this computer is found by its commits", async ({
  page,
}) => {
  await stopped(page);
  let located: unknown;
  await page.route("**/api/locate", (route) => {
    located = route.request().postDataJSON();
    return route.fulfill({
      json: {
        source: {
          kind: "local-range",
          repoPath: "/work/huge",
          base: "a".repeat(40),
          head: "b".repeat(40),
        },
        repoPath: "/work/huge",
        title: "Retry failed payments",
        commitCount: 7,
        commits: [
          { sha: "b".repeat(40), subject: "Add the retry loop", author: "Ada" },
          { sha: "c".repeat(40), subject: "Cover it with tests", author: "Ada" },
        ],
      },
    });
  });
  let created: { source?: { kind: string } } | undefined;
  await page.route("**/api/stories", (route) => {
    created = route.request().postDataJSON();
    return route.fulfill({ status: 202, json: { jobId: NEXT } });
  });
  await page.goto(`/run/${JOB}#token=${ENGINE_TOKEN}`);

  // (the dialog's title follows the step: the dialog is found without it)
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("This repository is big");
  await expect(dialog).toContainText("o/huge is 2.3 GB on GitHub");
  await expect(dialog).toContainText("clone it, or point to the change in a copy");
  await dialog.getByRole("button", { name: "Use a copy on this computer" }).click();

  // the real folder browser
  const folders = dialog.getByRole("list", { name: "Folders" });
  await expect(folders).toBeVisible();
  await dialog.getByRole("button", { name: "Look for the change here" }).click();
  await expect(dialog).toContainText("Found Retry failed payments in /work/huge");
  await expect(dialog.getByRole("list", { name: "Commits" })).toContainText("Add the retry loop");
  await expect(dialog).toContainText("and 5 earlier commits");
  await expect(dialog).toContainText("Would you like to get a story from this change?");
  expect(located).toMatchObject({ source: SOURCE });

  await dialog.getByRole("button", { name: "Get the story" }).click();
  await expect(page).toHaveURL(new RegExp(`/run/${NEXT}$`));
  expect(created?.source?.kind).toBe("local-range");
});

test("'Clone it anyway' starts the run again with the clone allowed", async ({ page }) => {
  await stopped(page);
  let retried: unknown;
  await page.route(`**/api/jobs/${JOB}/retry`, (route) => {
    retried = route.request().postDataJSON();
    return route.fulfill({ status: 202, json: { jobId: NEXT } });
  });
  await page.goto(`/run/${JOB}#token=${ENGINE_TOKEN}`);
  const dialog = page.getByRole("dialog", { name: "This repository is big" });
  await dialog.getByRole("button", { name: "Clone it anyway" }).click();
  await expect(page).toHaveURL(new RegExp(`/run/${NEXT}$`));
  expect(retried).toEqual({ cloneLarge: true });
});

test("closing the question leaves the choice on the page", async ({ page }) => {
  await stopped(page);
  await page.goto(`/run/${JOB}#token=${ENGINE_TOKEN}`);
  const dialog = page.getByRole("dialog", { name: "This repository is big" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  const note = page.getByRole("region", { name: "This repository is big" });
  await expect(note).toContainText("o/huge is 2.3 GB on GitHub");
  await note.getByRole("button", { name: "Choose what to do" }).click();
  await expect(dialog).toBeVisible();
});
