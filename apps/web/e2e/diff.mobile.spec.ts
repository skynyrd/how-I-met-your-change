import { expect, type Locator, type Page, test } from "@playwright/test";
import { blankFirstRows, syntheticStory } from "./diff-fixtures";
import { serveStory } from "./story-fixtures";

// The Diff page on a phone (Pixel 7): deep links land below the top bar,
// the file list folds away, and long lines wrap without sideways scrolling.

const STORY = "/fixture/retry-idempotency";

async function settledTop(section: Locator): Promise<number> {
  let last = Number.NaN;
  await expect
    .poll(
      async () => {
        const top = await section.evaluate((el) => Math.round(el.getBoundingClientRect().top));
        const still = top === last;
        last = top;
        return still;
      },
      { intervals: [150] },
    )
    .toBe(true);
  return last;
}

const pageOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

test("#file- lands on a later file, just below the top bar", async ({ page }) => {
  await page.goto(`${STORY}/diff#file-F8`);
  const section = page.locator("#file-F8");
  await expect(section).toBeVisible();
  const top = await settledTop(section);
  expect(top).toBeGreaterThanOrEqual(0);
  expect(top).toBeLessThanOrEqual(120);
});

test("#file- opens a collapsed file of Other changes", async ({ page }) => {
  await page.goto(`${STORY}/diff#file-F4`);
  const lockfile = page.locator("#file-F4");
  await expect(lockfile.getByRole("button", { expanded: true })).toBeVisible();
  const top = await settledTop(lockfile);
  expect(top).toBeGreaterThanOrEqual(0);
  expect(top).toBeLessThanOrEqual(120);
});

test("the file list folds away; picking a file lands on it", async ({ page }) => {
  await page.goto(`${STORY}/diff`);
  const tree = page.getByRole("navigation", { name: "Changed files" });
  const toggle = tree.getByRole("button", { name: /11 changed files/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(tree.getByRole("link", { name: /service\.test\.ts/ })).toBeHidden();
  // the back link and the filters stay at hand
  await expect(tree.getByRole("link", { name: "Back to the story" })).toBeVisible();
  await expect(tree.getByRole("radio", { name: "Story", exact: true })).toBeAttached();
  await expect(tree.getByText("Story", { exact: true })).toBeVisible();
  await toggle.click();
  await tree.getByRole("link", { name: /service\.test\.ts/ }).click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  const top = await settledTop(page.locator("#file-F8"));
  expect(top).toBeGreaterThanOrEqual(0);
  expect(top).toBeLessThanOrEqual(120);
});

test("deep Kotlin wraps on a phone; a label gets its own row under its line", async ({ page }) => {
  await serveStory(page, syntheticStory({ files: 6 }));
  await page.addInitScript(() => sessionStorage.setItem("himyc-token", "e2e"));
  await page.goto("/s/mock/diff#file-F3");
  const kotlin = page.locator("#file-F3");
  await expect(kotlin).toContainText("OrderAcceptanceService");
  await expect(page.getByRole("switch", { name: "Wrap lines" })).toBeChecked();
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  const scroller = kotlin.locator('[id^="L-"]').first().locator("xpath=../..");
  expect(await scroller.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  // every line's code starts on its first row
  await expect(kotlin.locator(".syn-kw").first()).toBeVisible();
  expect(await blankFirstRows(kotlin)).toEqual([]);
  // the label sits below its line's code, never beside or over it
  const line = kotlin.locator('[id^="L-"]', { has: page.getByRole("button", { name: /↗/ }) });
  const label = line.first().getByRole("button");
  const code = line.first().locator("> span:nth-child(5)");
  const [l, c] = [(await label.boundingBox())!, (await code.boundingBox())!];
  expect(l.y).toBeGreaterThanOrEqual(c.y + c.height - 1);
});
