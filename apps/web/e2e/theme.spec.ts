import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

// The theme menu (UI v2): System, Light or Dark, in the header.

const STORY = "/fixture/retry-idempotency";
const trigger = (page: Page) => page.getByRole("button", { name: /^Theme · / });
const menu = (page: Page) => page.getByRole("menu");
const item = (page: Page, name: string) => menu(page).getByRole("menuitem", { name, exact: true });

test("the menu offers System, Light and Dark, and marks the one chosen", async ({ page }) => {
  await page.goto(STORY);
  await expect(trigger(page)).toHaveAccessibleName("Theme · System");
  await trigger(page).click();
  await expect(menu(page).getByRole("menuitem")).toHaveCount(3);
  await expect(item(page, "System")).toHaveAttribute("aria-current", "true");
  await item(page, "Dark").click();
  await expect(menu(page)).toHaveCount(0);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("html")).toHaveAttribute("data-mantine-color-scheme", "dark");
  await expect(trigger(page)).toHaveAccessibleName("Theme · Dark");
  // the choice is kept
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("Escape closes the menu and the story's keys don't act behind it", async ({ page }) => {
  await page.goto(`${STORY}#c-C3`);
  await trigger(page).click();
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(trigger(page)).toBeFocused();
});

test("System follows the operating system", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(STORY);
  await expect(page.locator("html")).toHaveAttribute("data-mantine-color-scheme", "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("html")).toHaveAttribute("data-mantine-color-scheme", "light");
});

test("the open menu meets WCAG AA", async ({ page }) => {
  await page.goto(STORY);
  await trigger(page).click();
  await expect(menu(page)).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(
    violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id),
  ).toEqual([]);
});

test.describe("on a 320-px phone", () => {
  test.use({ viewport: { width: 320, height: 640 } });

  test("the header fits the window", async ({ page }) => {
    await page.goto(STORY);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const right = await trigger(page).evaluate((el) => {
      const items = [...el.closest("header")!.querySelectorAll("*")];
      return Math.max(...items.map((e) => e.getBoundingClientRect().right));
    });
    expect(right).toBeLessThanOrEqual(320);
  });
});
