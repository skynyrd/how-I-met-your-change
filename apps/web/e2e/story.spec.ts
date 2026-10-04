import { expect, type Page, test } from "@playwright/test";

const STORY = "/fixture/retry-idempotency";

function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

const stepper = (page: Page) => page.getByRole("navigation", { name: "Steps" });
const currentStep = (page: Page) => stepper(page).locator('[aria-current="step"]');
const tooltip = (page: Page) => page.getByRole("note", { name: /^Note \d+ of \d+$/ });

test("renders the reference story as a stepper without errors", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto(STORY);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("idempotency key");
  await expect(stepper(page).getByRole("button")).toHaveCount(8);
  await expect(currentStep(page)).toContainText("The problem");
  expect(errors).toEqual([]);
});

test("→ walks the notes of a step, then moves to the next step", async ({ page }) => {
  await page.goto(`${STORY}#c-C3`);
  await expect(currentStep(page)).toContainText("Charging at most once");
  await expect(tooltip(page)).toHaveAccessibleName("Note 1 of 2");
  await page.keyboard.press("ArrowRight");
  await expect(tooltip(page)).toHaveAccessibleName("Note 2 of 2");
  await page.keyboard.press("ArrowRight");
  await expect(currentStep(page)).toContainText("A timeout, then a harmless");
  await page.keyboard.press("ArrowLeft");
  await expect(currentStep(page)).toContainText("Charging at most once");
  await expect(tooltip(page)).toHaveAccessibleName("Note 2 of 2"); // back lands on the last note
  await page.keyboard.press("]");
  await page.keyboard.press("]");
  await expect(currentStep(page)).toContainText("Big picture");
});

test("each code step shows the change as before/after diff blocks", async ({ page }) => {
  await page.goto(`${STORY}#c-C3`);
  const block = page.getByRole("figure", { name: "src/payments/service.ts" });
  await expect(block).toBeVisible();
  await expect(block.getByText("Before", { exact: true })).toBeVisible();
  await expect(block.getByText("After", { exact: true })).toBeVisible();
  await expect(block.getByRole("button", { name: "Note 1" })).toBeVisible();
});

test("clicking a note marker opens its tooltip; Escape closes it", async ({ page }) => {
  await page.goto(`${STORY}#c-C3`);
  await page.getByRole("button", { name: "Note 2", exact: true }).click();
  await expect(tooltip(page)).toHaveAccessibleName("Note 2 of 2");
  await expect(tooltip(page)).toContainText("Stripe's side");
  await page.keyboard.press("Escape");
  await expect(tooltip(page)).toHaveCount(0);
});

test("the stepper jumps straight to a step, and the address follows", async ({ page }) => {
  await page.goto(STORY);
  await stepper(page)
    .getByRole("button", { name: /Remembering keys/ })
    .click();
  await expect(page).toHaveURL(/#c-C2$/);
  await expect(page.getByRole("heading", { level: 2 })).toHaveText(
    "Remembering keys in the database",
  );
});

test("mod-click on a reference opens Diff with its lines highlighted", async ({ page }) => {
  await page.goto(`${STORY}#c-C3`);
  const ref = page.locator("main button[title*='lines']:not([data-context])").first();
  await ref.click({ modifiers: ["ControlOrMeta"] });
  await expect(page).toHaveURL(/\/diff#ref=R\d+$/);
  await expect(page.locator("[data-hl]").first()).toBeInViewport();
});

test("d opens Diff and comes back; a concept label in Diff leads to its step", async ({ page }) => {
  await page.goto(STORY);
  await expect(currentStep(page)).toBeVisible();
  await page.keyboard.press("d");
  await expect(page).toHaveURL(/\/diff$/);
  await page
    .getByRole("button", { name: /Charging at most once/ })
    .first()
    .click();
  await expect(page).toHaveURL(new RegExp(`${STORY}#c-C\\d$`));
  await expect(currentStep(page)).toBeVisible();
  const id = new URL(page.url()).hash.slice(1);
  await expect(page.locator(`main[data-step="${id}"]`)).toBeVisible();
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
  await rows.first().click();
  await expect(rows.first()).toHaveAttribute("aria-expanded", "true");
  await expect(ledger.locator("section[id^='file-']").first()).toBeVisible();
});

test("check-yourself mode hides answers until revealed", async ({ page }) => {
  await page.goto(`${STORY}#fits`);
  await page.getByRole("button", { name: "Check yourself" }).click();
  await expect(page.getByRole("button", { name: "Show all answers" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const reveal = page.getByRole("button", { name: "Think about it, then reveal" });
  await expect(reveal).toHaveCount(7);
  await reveal.first().click();
  await expect(reveal).toHaveCount(6);
});

test("the theme menu switches colors and fonts, and remembers the choice", async ({ page }) => {
  await page.goto(STORY);
  const html = page.locator("html");
  const menu = page.getByRole("button", { name: /^Theme/ });
  await menu.click();
  await expect(page.getByRole("menuitemradio")).toHaveCount(16); // Auto + 15 themes
  await page.getByRole("menuitemradio", { name: /Dracula/ }).click();
  await expect(html).toHaveAttribute("data-theme", "dracula");
  const font = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
  expect(font).toContain("Fraunces");
  await page.reload();
  await expect(html).toHaveAttribute("data-theme", "dracula");
  await menu.click();
  await page.getByRole("menuitemradio", { name: /^Auto/ }).click();
  await expect(html).not.toHaveAttribute("data-theme", /.*/);
});

test("undocumented motivation is labelled and its evidence opens inline", async ({ page }) => {
  await page.goto("/fixture/pagination-fix#problem");
  await expect(page.locator("main [data-evidence='undocumented']")).toBeVisible();
  const marker = page.locator("main").getByRole("button", { name: "Evidence: inferred" }).first();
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

test("reference stories explain where questions come from", async ({ page }) => {
  await page.goto(`${STORY}#c-C1`);
  await expect(page.getByRole("region", { name: "Ask about this step" })).toContainText(
    "Questions are answered by your Claude Code",
  );
});
