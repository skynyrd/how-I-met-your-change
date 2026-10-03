import { expect, test } from "@playwright/test";

const STORY = "/fixture/retry-idempotency";

test("narrow screens read as one column with frames inline", async ({ page }) => {
  await page.goto(STORY);
  await expect(page.getByRole("navigation", { name: "Chapters" })).toBeHidden();
  await expect(
    page.getByRole("complementary", { name: "Code and diagrams for the current step" }),
  ).toHaveCount(0);
  await expect(page.locator("#c-C1 figure").first()).toBeAttached();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("tapping a reference on a phone opens it in Diff", async ({ page }) => {
  await page.goto(`${STORY}#c-C2`);
  await page.locator("#c-C2 button[title*='lines']:not([data-context])").first().click();
  await expect(page).toHaveURL(/\/diff#ref=R\d+$/);
  await expect(page.locator("[data-hl]").first()).toBeInViewport();
});
