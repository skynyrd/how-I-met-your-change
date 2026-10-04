import { expect, test } from "@playwright/test";

const STORY = "/fixture/retry-idempotency";

test("narrow screens: one column, the steps scroll sideways, no page overflow", async ({
  page,
}) => {
  await page.goto(`${STORY}#c-C3`);
  await expect(page.getByRole("navigation", { name: "Steps" })).toBeVisible();
  await expect(page.getByRole("figure", { name: "src/payments/service.ts" })).toBeAttached();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("a phone shows the diff unified, with the open note inline", async ({ page }) => {
  await page.goto(`${STORY}#c-C3`);
  const block = page.getByRole("figure", { name: "src/payments/service.ts" });
  await expect(block).toHaveAttribute("data-view", "unified");
  const note = page.getByRole("note", { name: "Note 1 of 2" });
  await expect(note).toBeVisible();
  const [b, n] = [(await block.boundingBox())!, (await note.boundingBox())!];
  expect(n.x).toBeGreaterThanOrEqual(b.x - 1);
  expect(n.x + n.width).toBeLessThanOrEqual(b.x + b.width + 1);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("the pager walks notes and steps on a phone", async ({ page }) => {
  await page.goto(`${STORY}#c-C3`);
  const pager = page.getByRole("navigation", { name: "Walkthrough" });
  await pager.getByRole("button", { name: "Next note →" }).click();
  await expect(page.getByRole("note", { name: "Note 2 of 2" })).toBeVisible();
  await pager.getByRole("button", { name: /^Next: / }).click();
  await expect(page).toHaveURL(/#c-C4(\/\d+)?$/);
});
