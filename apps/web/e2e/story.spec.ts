import { expect, type Page, test } from "@playwright/test";

const STORY = "/fixture/retry-idempotency";

function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

/** The chapter whose rail entry is marked current. */
const currentChapter = (page: Page) =>
  page.locator('nav[aria-label="Chapters"] li[data-state="current"] a');

test("renders the reference story without errors", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto(STORY);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("idempotency key");
  await expect(page.locator("section[data-kind]")).toHaveCount(7);
  await expect(page.locator("#other")).toBeVisible();
  expect(errors).toEqual([]);
});

test("keyboard: ] moves chapter by chapter, j steps, d opens Diff", async ({ page }) => {
  await page.goto(STORY);
  await expect(page.locator("#problem")).toBeAttached();
  await page.keyboard.press("]");
  await expect(page.locator("#problem")).toBeInViewport();
  await expect(currentChapter(page)).toHaveAttribute("href", "#problem");
  await page.keyboard.press("]");
  await expect(currentChapter(page)).toHaveAttribute("href", "#solution");
  const before = await page.evaluate(() => scrollY);
  await page.keyboard.press("j");
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(before);
  await page.keyboard.press("d");
  await expect(page).toHaveURL(/\/diff$/);
  await expect(page.getByRole("navigation", { name: "Changed files" })).toBeVisible();
  await page.keyboard.press("d");
  await expect(page).toHaveURL(new RegExp(`${STORY}(#[\\w-]+)?$`));
});

test("clicking a reference pins its code on the stage", async ({ page }) => {
  await page.goto(`${STORY}#c-C2`);
  const chapter = page.locator("#c-C2");
  const ref = chapter.locator("button[title*='lines']").first();
  const path = (await ref.getAttribute("title"))!.split(" · ")[0]!;
  await ref.click();
  const stage = page.getByRole("complementary", { name: "Code and diagrams for the current step" });
  await expect(stage.getByRole("figure", { name: `${path}, lines` })).toBeVisible();
});

test("mod-click on a reference opens Diff with its lines highlighted", async ({ page }) => {
  await page.goto(`${STORY}#c-C3`);
  const ref = page.locator("#c-C3 button[title*='lines']:not([data-context])").first();
  await ref.click({ modifiers: ["ControlOrMeta"] });
  await expect(page).toHaveURL(/\/diff#ref=R\d+$/);
  const highlighted = page.locator("[data-hl]");
  await expect(highlighted.first()).toBeInViewport();
  expect(await highlighted.count()).toBeGreaterThan(0);
});

test("a concept label in Diff leads back to its chapter", async ({ page }) => {
  await page.goto(`${STORY}/diff`);
  const partOf = page.getByRole("button", { name: /Charging at most once/ }).first();
  await partOf.click();
  await expect(page).toHaveURL(new RegExp(`${STORY}#c-C\\d$`));
  const id = new URL(page.url()).hash.slice(1);
  await expect(page.locator(`#${id}`)).toBeInViewport();
});

test("Diff filters files by tier", async ({ page }) => {
  await page.goto(`${STORY}/diff`);
  const tree = page.getByRole("navigation", { name: "Changed files" });
  const dimmed = tree.locator("li[data-dim]");
  await expect(dimmed).toHaveCount(0);
  const story = tree.getByRole("button", { name: "Story", exact: true });
  await story.click();
  await expect(story).toHaveAttribute("aria-pressed", "true");
  expect(await dimmed.count()).toBeGreaterThan(0);
});

test("other changes are listed and expand to their diff", async ({ page }) => {
  await page.goto(`${STORY}#other`);
  const ledger = page.getByRole("list", { name: "Other changes" });
  const rows = ledger.locator("button[aria-expanded]");
  await expect(rows).toHaveCount(5);
  const first = rows.first();
  await first.click();
  await expect(first).toHaveAttribute("aria-expanded", "true");
  await expect(ledger.locator("section[id^='file-']").first()).toBeVisible();
});

test("deep link restores the chapter and the rail follows", async ({ page }) => {
  await page.goto(`${STORY}#c-C3`);
  await expect(page.locator("#c-C3")).toBeInViewport();
  await expect(currentChapter(page)).toHaveAttribute("href", "#c-C3");
});

test("check-yourself mode hides answers until revealed", async ({ page }) => {
  await page.goto(`${STORY}#fits`);
  const toggle = page.getByRole("button", { name: "Check yourself" });
  await toggle.click();
  await expect(page.getByRole("button", { name: "Show all answers" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const reveal = page.getByRole("button", { name: "Think about it, then reveal" });
  await expect(reveal).toHaveCount(7);
  await reveal.first().click();
  await expect(reveal).toHaveCount(6);
});

test("theme toggle cycles and persists", async ({ page }) => {
  await page.goto(STORY);
  const html = page.locator("html");
  const toggle = page.getByRole("button", { name: "Auto" });
  await toggle.click();
  await expect(html).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "Day" }).click();
  await expect(html).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(html).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "Night" }).click();
  await expect(html).not.toHaveAttribute("data-theme", /.*/);
});

test("undocumented motivation is labelled and its evidence opens inline", async ({ page }) => {
  await page.goto("/fixture/pagination-fix#problem");
  await expect(page.locator("#problem [data-evidence='undocumented']")).toBeVisible();
  const marker = page
    .locator("#problem")
    .getByRole("button", { name: "Evidence: inferred" })
    .first();
  await marker.click();
  await expect(marker).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("complementary", { name: /^Evidence for:/ })).toBeVisible();
  await page.getByRole("button", { name: "Close evidence" }).click();
  await expect(page.getByRole("complementary", { name: /^Evidence for:/ })).toHaveCount(0);
});

test("a partial story says so up front", async ({ page }) => {
  await page.goto("/fixture/retry-idempotency-partial");
  await expect(page.locator("#start").getByRole("note")).toBeVisible();
});

test("home lists the reference stories", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: /rounds up/ }).click();
  await expect(page).toHaveURL(/\/fixture\/pagination-fix$/);
});
