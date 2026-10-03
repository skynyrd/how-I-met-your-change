import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const PAGES = [
  ["home", "/"],
  ["story", "/fixture/retry-idempotency"],
  ["compact story", "/fixture/pagination-fix"],
  ["diff", "/fixture/retry-idempotency/diff"],
] as const;

for (const theme of ["light", "dark"] as const) {
  for (const [name, url] of PAGES) {
    test(`${name} has no serious accessibility violations (${theme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(url);
      await page.waitForLoadState("networkidle");
      const { violations } = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      const serious = violations
        .filter((v) => v.impact === "serious" || v.impact === "critical")
        .map((v) => `${v.id}: ${v.help} (${v.nodes.length}) e.g. ${v.nodes[0]?.target.join(" ")}`);
      expect(serious).toEqual([]);
    });
  }
}
