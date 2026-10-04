import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

// The theme menu (Epic 08): a menu of radio items with its own keys, cheap to open.

const STORY = "/fixture/retry-idempotency";
const trigger = (page: Page) => page.getByRole("button", { name: /^Theme · / });
const menu = (page: Page) => page.getByRole("menu", { name: "Themes" });
const item = (page: Page, name: string) =>
  menu(page).getByRole("menuitemradio", { name, exact: true });
const currentStep = (page: Page) =>
  page.getByRole("navigation", { name: "Steps" }).locator('[aria-current="step"]');
const tooltip = (page: Page) => page.getByRole("note", { name: /^Note \d+ of \d+$/ });

test("the theme menu moves with the arrow keys, and its keys stay in the menu", async ({
  page,
}) => {
  await page.goto(`${STORY}#c-C3`);
  await expect(tooltip(page)).toHaveAccessibleName("Note 1 of 2");
  await trigger(page).focus();
  await page.keyboard.press("Enter");
  await expect(menu(page)).toBeVisible();
  // opens on the chosen theme (Auto), with ✓ on it
  await expect(item(page, "Auto")).toBeFocused();
  await expect(item(page, "Auto")).toHaveAttribute("aria-checked", "true");
  await expect(item(page, "Auto")).toContainText("✓");
  await page.keyboard.press("ArrowDown");
  await expect(item(page, "Paper")).toBeFocused();
  await page.keyboard.press("End");
  await expect(item(page, "Ayu Light")).toBeFocused();
  await page.keyboard.press("Home");
  await expect(item(page, "Auto")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(item(page, "Ayu Light")).toBeFocused();
  // type-ahead: "so" is Solarized Light, "n" then Nord
  await page.keyboard.type("so");
  await expect(item(page, "Solarized Light")).toBeFocused();
  await page.waitForTimeout(800);
  await page.keyboard.type("n");
  await expect(item(page, "Nord")).toBeFocused();

  // → and the story's other keys don't act behind the menu
  for (const key of ["ArrowRight", "]", "d", "j"]) await page.keyboard.press(key);
  await expect(currentStep(page)).toContainText("Charging at most once");
  await expect(tooltip(page)).toHaveAccessibleName("Note 1 of 2");
  await expect(page).toHaveURL(/\/fixture\/retry-idempotency(#.*)?$/);

  // Escape closes the menu only: the note stays open, focus goes back to the trigger
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(tooltip(page)).toHaveAccessibleName("Note 1 of 2");
  await expect(trigger(page)).toBeFocused();
});

test("Enter or Space chooses a theme; focus returns to the trigger", async ({ page }) => {
  await page.goto(STORY);
  await trigger(page).focus();
  await page.keyboard.press("ArrowDown");
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(item(page, "Ink")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(menu(page)).toHaveCount(0);
  await expect(trigger(page)).toBeFocused();
  await expect(trigger(page)).toHaveText("Theme · Ink");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  await page.keyboard.press("Enter");
  await expect(item(page, "Ink")).toBeFocused();
  await expect(item(page, "Ink")).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press(" ");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "solarized-light");
  // the choice is kept
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "solarized-light");
});

test("Tab and a click elsewhere close the menu", async ({ page }) => {
  await page.goto(STORY);
  await trigger(page).click();
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(menu(page)).toHaveCount(0);
  await trigger(page).click();
  await expect(menu(page)).toBeVisible();
  // the headline's left end, away from the menu (which opens under the trigger, on the right)
  await page.getByRole("heading", { level: 1 }).click({ position: { x: 4, y: 4 } });
  await expect(menu(page)).toHaveCount(0);
});

test("opening the menu downloads no font, and every theme shows at once at 1440×900", async ({
  page,
}) => {
  await page.goto(STORY);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const fonts: string[] = [];
  page.on("request", (r) => {
    if (/\.woff2?(\?|$)/.test(r.url())) fonts.push(r.url());
  });
  await trigger(page).click();
  await expect(menu(page).getByRole("menuitemradio")).toHaveCount(16);
  await page.waitForTimeout(500);
  expect(fonts).toEqual([]);
  // two columns: no scrolling inside the menu, every entry in the window
  const m = await menu(page).evaluate((el) => ({
    scroll: el.scrollHeight - el.clientHeight,
    bottom: el.getBoundingClientRect().bottom,
  }));
  expect(m.scroll).toBe(0);
  expect(m.bottom).toBeLessThanOrEqual(900);
  // a preview takes its own fonts when it is focused
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(item(page, "Ink")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(item(page, "Solarized Light")).toBeFocused();
  await expect.poll(() => fonts.some((f) => /source-serif/.test(f))).toBe(true);
});

test.describe("on a 320-px phone", () => {
  test.use({ viewport: { width: 320, height: 640 } });

  test("a long theme name doesn't push the top bar past the window", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("himyc-theme", "catppuccin-mocha"));
    await page.goto(STORY);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    // the name may end in …, but the button still says it in full
    await expect(trigger(page)).toHaveAccessibleName("Theme · Catppuccin Mocha");
    const bar = await trigger(page).evaluate((el) => {
      const right = (e: Element) => e.getBoundingClientRect().right;
      const items = [...el.closest("header")!.querySelectorAll("*")];
      return Math.max(...items.map(right));
    });
    expect(bar).toBeLessThanOrEqual(320);
    await trigger(page).click();
    const box = (await menu(page).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
  });
});

for (const theme of ["ayu-light", "solarized-dark", "monokai"])
  test(`the menu's focus ring and its checked entry are distinct and AA (${theme})`, async ({
    page,
  }) => {
    await page.addInitScript((t) => localStorage.setItem("himyc-theme", t), theme);
    await page.goto(STORY);
    await trigger(page).focus();
    await page.keyboard.press("Enter");
    const checked = menu(page).locator('[aria-checked="true"]');
    await expect(checked).toBeFocused();
    // the ring is the theme's focus color, outside the entry
    const ring = await checked.evaluate((el) => {
      const s = getComputedStyle(el);
      const focus = getComputedStyle(document.documentElement).getPropertyValue("--focus").trim();
      const probe = document.createElement("i");
      probe.style.color = focus;
      document.body.append(probe);
      const want = getComputedStyle(probe).color;
      probe.remove();
      return { color: s.outlineColor, want, style: s.outlineStyle, offset: s.outlineOffset };
    });
    expect(ring).toEqual({ color: ring.want, style: "solid", offset: "2px", want: ring.want });
    // checked is ✓ and weight, not a ring: the next entry has neither
    await page.keyboard.press("ArrowDown");
    const outline = await checked.evaluate((el) => getComputedStyle(el).outlineStyle);
    expect(outline).toBe("none");
    await expect(checked).toContainText("✓");
    const axe = await new AxeBuilder({ page })
      .include('[role="menu"]')
      .withTags(["wcag2a", "wcag2aa"])
      .analyze();
    expect(axe.violations).toEqual([]);
  });
