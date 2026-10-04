import { expect, test } from "@playwright/test";

test("home on a phone: one column of cards, a one-line top bar, no page overflow", async ({
  page,
}) => {
  await page.goto("/");
  const cards = page.getByRole("region", { name: /Reference stories/ }).getByRole("listitem");
  await expect(cards).toHaveCount(3);
  const [first, second] = [await cards.nth(0).boundingBox(), await cards.nth(1).boundingBox()];
  expect(second!.y).toBeGreaterThan(first!.y + first!.height - 1); // stacked
  const bar = await page.getByRole("banner").boundingBox();
  expect(bar!.height).toBeLessThanOrEqual(56);
  await expect(page.getByRole("link", { name: /How I Met Your Change — home/ })).toBeVisible();
  // against the device width: a phone widens innerWidth to fit content that overflows
  const width = page.viewportSize()!.width;
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(overflow).toBeLessThanOrEqual(width);
});
