import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { THEMES } from "../src/design/themes";

// The home page without the engine: reference stories as cards (fixture mode).

test("reference stories are cards: badges, status, models, counts; one link each", async ({
  page,
}) => {
  await page.goto("/");
  const section = page.getByRole("region", { name: /Reference stories/ });
  const cards = section.getByRole("listitem");
  await expect(cards).toHaveCount(3);

  const pr = cards.filter({ hasText: "degraded step" });
  await expect(pr).toContainText("acme/shop");
  await expect(pr).toContainText("PR #482");
  await expect(pr).toContainText("Partial");
  await expect(pr).toContainText("Hand-written");
  // a dot to see, a comma to hear
  await expect(pr.getByText("11 files").locator("..")).toMatchAriaSnapshot(
    "- paragraph: 11 files, 7 steps, 2 warnings",
  );
  // the badge's tooltip (the full location) is reachable: the badge sits above the card's link
  const badge = pr.getByTitle("github.com/acme/shop");
  await expect(badge).toBeVisible();
  const at = await badge.boundingBox();
  expect(
    await page.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.closest("[title]")?.getAttribute("title"),
      { x: at!.x + at!.width / 2, y: at!.y + at!.height / 2 },
    ),
  ).toBe("github.com/acme/shop");

  // the card is one link, named by its headline (code marks dropped)
  const fix = cards.filter({ hasText: "catalog" });
  await expect(fix.getByRole("link")).toHaveCount(1);
  await expect(fix.getByRole("link")).toHaveAccessibleName(
    "pageCount() now rounds up, so a partly filled last page is no longer dropped.",
  );
  await expect(fix).toContainText("commit 95b5e5f");
  // anywhere on the card opens the story (here: its top-left corner)
  await fix.click({ position: { x: 6, y: 6 } });
  await expect(page).toHaveURL(/\/fixture\/pagination-fix$/);
});

test("without the engine, the library explains where stories come from", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Your stories" })).toContainText("pnpm himyc open");
});

for (const t of THEMES)
  test(`home has no serious accessibility violations (${t.name})`, async ({ page }) => {
    await page.addInitScript((id) => localStorage.setItem("himyc-theme", id), t.id);
    await page.goto("/");
    await expect(page.getByRole("region", { name: /Reference stories/ })).toBeVisible();
    await page.waitForLoadState("networkidle");
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    const serious = violations
      .filter((v) => v.impact === "serious" || v.impact === "critical")
      .map((v) => `${v.id}: ${v.nodes.length} e.g. ${v.nodes[0]?.target.join(" ")}`);
    expect(serious).toEqual([]);
  });
