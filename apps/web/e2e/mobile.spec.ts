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
  // the step slides in: both boxes are read in one frame, once it has settled
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity),
  );
  await expect
    .poll(() =>
      page.evaluate(() => {
        const b = document
          .querySelector('figure[aria-label="src/payments/service.ts"]')!
          .getBoundingClientRect();
        const n = document.querySelector('[role="note"][aria-label="Note 1 of 2"]')!;
        const r = n.getBoundingClientRect();
        return r.left >= b.left - 1 && r.right <= b.right + 1;
      }),
    )
    .toBe(true);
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
