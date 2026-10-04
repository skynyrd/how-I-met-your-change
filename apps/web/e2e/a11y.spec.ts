import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { engineLikeStory, MOCK_STORY, serveStory } from "./story-fixtures";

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

// a story like the engine writes: a summary note open, unified view, the divider
for (const theme of ["light", "dark"] as const)
  test(`summary notes and the unified view stay accessible (${theme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.addInitScript(() => localStorage.setItem("himyc-diff-view", "unified"));
    await serveStory(page, engineLikeStory());
    await page.goto(MOCK_STORY);
    await page
      .getByRole("navigation", { name: "Steps" })
      .getByRole("button", { name: /Charging at most once/ })
      .click();
    await page.getByRole("button", { name: "Note 3", exact: true }).click();
    await expect(page.getByRole("note", { name: "Note 3 of 3" })).toContainText("Summary");
    await page.waitForLoadState("networkidle");
    const { violations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    const serious = violations
      .filter((v) => v.impact === "serious" || v.impact === "critical")
      .map((v) => `${v.id}: ${v.help} (${v.nodes.length}) e.g. ${v.nodes[0]?.target.join(" ")}`);
    expect(serious).toEqual([]);
  });

// every theme keeps AA on a code step (story text, diff tints, syntax colors, the active note)
const THEME_IDS = [
  "solarized-light",
  "solarized-dark",
  "dracula",
  "nord",
  "gruvbox-dark",
  "monokai",
  "one-dark",
  "github-light",
  "tokyo-night",
  "catppuccin-latte",
  "catppuccin-mocha",
  "rose-pine",
  "ayu-light",
];
for (const id of THEME_IDS)
  test(`theme ${id} has no serious accessibility violations`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem("himyc-theme", t), id);
    await page.goto("/fixture/retry-idempotency#c-C3");
    await page.waitForLoadState("networkidle");
    await expect(page.locator("html")).toHaveAttribute("data-theme", id);
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    const serious = violations
      .filter((v) => v.impact === "serious" || v.impact === "critical")
      .map((v) => `${v.id}: ${v.nodes.length} e.g. ${v.nodes[0]?.target.join(" ")}`);
    expect(serious).toEqual([]);
  });
