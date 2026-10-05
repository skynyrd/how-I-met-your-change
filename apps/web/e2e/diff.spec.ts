import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { blankFirstRows, syntheticStory } from "./diff-fixtures";
import { serveStory } from "./story-fixtures";

// The Diff page (Epic 11): deep links land, `d` goes back, long lines wrap,
// and a big diff renders and highlights only what is near the viewport.

const STORY = "/fixture/retry-idempotency";

function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

/** The section's top, in px below the viewport top, once it has stopped moving. */
async function settledTop(section: Locator): Promise<number> {
  let last = Number.NaN;
  await expect
    .poll(
      async () => {
        const top = await section.evaluate((el) => Math.round(el.getBoundingClientRect().top));
        const still = top === last;
        last = top;
        return still;
      },
      { intervals: [150] },
    )
    .toBe(true);
  return last;
}

/** A synthetic story served as the engine would, at /s/mock (token preset). */
async function serveSynthetic(page: Page, options: Parameters<typeof syntheticStory>[0]) {
  await serveStory(page, syntheticStory(options));
  await page.addInitScript(() => sessionStorage.setItem("himyc-token", "e2e"));
}

test.describe("deep links", () => {
  test("#file- lands on a later file, just below the top bar", async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto(`${STORY}/diff#file-F8`);
    const section = page.locator("#file-F8");
    await expect(section).toBeVisible();
    const top = await settledTop(section);
    expect(top).toBeGreaterThanOrEqual(0);
    expect(top).toBeLessThanOrEqual(120);
    // the file is marked in the tree
    await expect(
      page.getByRole("navigation", { name: "Changed files" }).locator('[aria-current="location"]'),
    ).toContainText("service.test.ts");
    expect(errors).toEqual([]);
  });

  test("#file- opens a collapsed file of Other changes", async ({ page }) => {
    await page.goto(`${STORY}/diff`);
    const lockfile = page.locator("#file-F4");
    await expect(lockfile.getByRole("button", { expanded: false })).toBeVisible();
    await page.goto(`${STORY}/diff#file-F4`);
    await expect(lockfile.getByRole("button", { expanded: true })).toBeVisible();
    await expect(lockfile.locator('[id^="L-"]').first()).toBeVisible();
    const top = await settledTop(lockfile);
    expect(top).toBeGreaterThanOrEqual(0);
    expect(top).toBeLessThanOrEqual(120);
  });

  test("a file in the tree opens and lands the same way", async ({ page }) => {
    await page.goto(`${STORY}/diff`);
    await page
      .getByRole("navigation", { name: "Changed files" })
      .getByRole("link", { name: /service\.ts/ })
      .last()
      .click();
    await expect(page).toHaveURL(/\/diff#file-F9$/);
    const top = await settledTop(page.locator("#file-F9"));
    expect(top).toBeGreaterThanOrEqual(0);
    expect(top).toBeLessThanOrEqual(120);
  });

  test("#ref= highlights the reference's lines and centers the first", async ({ page }) => {
    await page.goto(`${STORY}/diff#ref=R8`);
    const first = page.locator("[data-hl]").first();
    await expect(first).toBeInViewport();
    const mid = await settledTop(first);
    const height = page.viewportSize()!.height;
    expect(Math.abs(mid - height / 2)).toBeLessThan(height / 4);
  });

  test("a deep link lands exactly in a 117-file diff", async ({ page }) => {
    await serveSynthetic(page, { files: 117 });
    await page.goto("/s/mock/diff#file-F100");
    const section = page.locator("#file-F100");
    await expect(section).toBeVisible();
    const top = await settledTop(section);
    expect(top).toBeGreaterThanOrEqual(0);
    expect(top).toBeLessThanOrEqual(120);
  });
});

test.describe("back to the story", () => {
  test("d without a story to return to opens the story's start", async ({ page }) => {
    await page.goto(`${STORY}/diff`);
    await expect(page.getByRole("navigation", { name: "Changed files" })).toBeVisible();
    await page.keyboard.press("d");
    await expect(page).toHaveURL(new RegExp(`${STORY}$`));
    await expect(page.getByRole("navigation", { name: "Steps" })).toBeVisible();
  });

  test("opened by the story (state.from), d goes back in history to the reader's place", async ({
    page,
  }) => {
    await page.goto(`${STORY}#c-C3`);
    await expect(page.getByRole("navigation", { name: "Steps" })).toBeVisible();
    // what the story does: navigate(…/diff#file-F9, { state: { from: "story" } })
    await page.evaluate((to) => {
      history.pushState(
        { usr: { from: "story" }, key: "e2e", idx: (history.state?.idx ?? 0) + 1 },
        "",
        to,
      );
      dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
    }, `${STORY}/diff#file-F9`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^Diff of /);
    await page.keyboard.press("d");
    await expect(page).toHaveURL(new RegExp(`${STORY}#c-C3$`));
  });

  test("the back link does the same, and the d hint stays", async ({ page }) => {
    await page.goto(`${STORY}/diff#file-F9`);
    const tree = page.getByRole("navigation", { name: "Changed files" });
    await expect(tree.locator("p", { hasText: /^d back to the story$/ })).toBeVisible();
    await tree.getByRole("link", { name: "Back to the story" }).click();
    await expect(page).toHaveURL(new RegExp(`${STORY}$`));
  });
});

test.describe("the file list", () => {
  test("All / Story / Other filters the list and the files", async ({ page }) => {
    await page.goto(`${STORY}/diff`);
    const tree = page.getByRole("navigation", { name: "Changed files" });
    const filters = tree.getByRole("group", { name: "Filter files" });
    await expect(filters.getByRole("radio", { name: "All" })).toBeChecked();
    await expect(tree.getByRole("link", { name: /pnpm-lock\.yaml/ })).toBeVisible();
    await expect(page.locator("#file-F4")).toHaveCount(1);
    // Story: the story's and supporting files only, in the list and on the page
    await filters.getByText("Story", { exact: true }).click();
    await expect(filters.getByRole("radio", { name: "Story" })).toBeChecked();
    await expect(tree.getByRole("link", { name: /pnpm-lock\.yaml/ })).toHaveCount(0);
    await expect(tree.getByRole("link", { name: /keys\.ts/ })).toBeVisible();
    await expect(page.locator("#file-F4")).toHaveCount(0);
    // Other: only what the story set aside
    await filters.getByText("Other", { exact: true }).click();
    await expect(tree.getByRole("link", { name: /keys\.ts/ })).toHaveCount(0);
    await expect(tree.getByRole("link", { name: /pnpm-lock\.yaml/ })).toBeVisible();
  });

  test("a file shows its step, and its step badge leads back to the story", async ({ page }) => {
    await page.goto(`${STORY}/diff#file-F9`);
    const file = page.locator("#file-F9");
    const step = file.getByRole("button", { name: /^Step 5 · / });
    await expect(step).toBeVisible();
    await step.click();
    await expect(page).toHaveURL(new RegExp(`${STORY}#c-`));
    await expect(page.getByRole("navigation", { name: "Steps" })).toBeVisible();
  });
});

test.describe("long lines", () => {
  // Kotlin indented 12–16 columns with lines of 120+ characters
  test("wrap by default below 1600 px: no sideways scroll, labels clear of the code", async ({
    page,
  }) => {
    await serveSynthetic(page, { files: 6 });
    await page.goto("/s/mock/diff#file-F3");
    const kotlin = page.locator("#file-F3");
    await expect(kotlin).toContainText("OrderAcceptanceService");
    const wrap = page.getByRole("switch", { name: "Wrap lines" });
    await expect(wrap).toBeChecked();
    const scroller = kotlin.locator('[id^="L-"]').first().locator("xpath=../..");
    expect(await scroller.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    // the shared indentation is hidden, and said so
    await expect(kotlin.getByText(/^indent −\d+$/).first()).toBeVisible();

    const overlaps = await kotlin.evaluate((file) => {
      const boxes = (sel: string) =>
        [...file.querySelectorAll<HTMLElement>(sel)].map((e) => e.getBoundingClientRect());
      const labels = boxes('[id^="L-"] button');
      const code = boxes('[id^="L-"] > span:nth-child(5)');
      return {
        labels: labels.length,
        hits: labels.filter((l) =>
          code.some(
            (c) => l.left < c.right && c.left < l.right && l.top < c.bottom && c.top < l.bottom,
          ),
        ).length,
      };
    });
    expect(overlaps.labels).toBeGreaterThan(0);
    expect(overlaps.hits).toBe(0);

    // off: lines scroll sideways again, and the choice is remembered
    await wrap.click();
    await expect(wrap).not.toBeChecked();
    await expect
      .poll(() => scroller.evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeGreaterThan(100);
    await page.reload();
    await expect(page.getByRole("switch", { name: "Wrap lines" })).not.toBeChecked();
  });
});

test.describe("long lines in a narrow column", () => {
  // ~52 columns of code beside the file list (it folds away at 900 px): well
  // under the 60-column hint; at 1024 px the column sits right at it, and the
  // browser's font metrics tipped it either way
  test.use({ viewport: { width: 960, height: 800 } });

  test("a wrapped line starts beside its indent, and breaks between names", async ({ page }) => {
    await serveSynthetic(page, { files: 6 });
    await page.goto("/s/mock/diff#file-F3");
    const kotlin = page.locator("#file-F3");
    await expect(kotlin.locator(".syn-kw").first()).toBeVisible();
    // `.setStatementDescriptor(restaurant.statementName())` does not fit beside
    // its 8 columns of indentation here: it used to leave its first row empty
    expect(await blankFirstRows(kotlin)).toEqual([]);
    // the column holds fewer than 60 columns, so shorter lines get break points too
    const line = kotlin.locator('[id^="L-"]', { hasText: "setStatementDescriptor" }).first();
    expect(await line.locator("wbr").count()).toBeGreaterThan(0);
    // the indentation is still in the text
    expect(await line.evaluate((el) => el.children[4]!.textContent)).toMatch(
      /^ {8}\.setStatementDescriptor\(/,
    );
  });
});

test.describe("a big diff", () => {
  test("files far away are not rendered, and only code near the viewport is highlighted", async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await serveSynthetic(page, { files: 117 });
    await page.goto("/s/mock/diff");
    const first = page.locator("#file-F1");
    // the highlighting worker starts cold (dev server, grammars on demand): slow under load
    await expect(first.locator(".syn-kw").first()).toBeVisible({ timeout: 15_000 });
    const far = page.locator("#file-F110");
    expect(await far.evaluate((el) => getComputedStyle(el).contentVisibility)).toBe("auto");
    await expect(far.locator('[class*="syn-"]')).toHaveCount(0);
    await far.scrollIntoViewIfNeeded();
    await expect(far.locator('[class*="syn-"]').first()).toBeVisible({ timeout: 15_000 });
    expect(errors).toEqual([]);
  });
});

for (const theme of ["light", "dark"] as const)
  test(`the Diff page has one h1, named for the story (${theme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto(`${STORY}/diff`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Diff of Make payment retries idempotent",
    );
    const { violations } = await new AxeBuilder({ page })
      .withRules(["page-has-heading-one", "heading-order", "button-name", "link-name"])
      .analyze();
    expect(violations.map((v) => v.id)).toEqual([]);
  });

// every theme keeps AA on the Diff page: syntax colors on the add/del tints,
// the label column, a highlighted reference, the wrap toggle
const THEME_IDS = ["light", "dark"];
for (const id of THEME_IDS)
  test(`the Diff page meets WCAG AA in ${id}`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem("himyc-theme", t), id);
    await page.goto(`${STORY}/diff#ref=R8`);
    await expect(page.locator("html")).toHaveAttribute("data-theme", id);
    await expect(page.locator("#file-F9 .syn-kw").first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    const serious = violations
      .filter((v) => v.impact === "serious" || v.impact === "critical")
      .map((v) => `${v.id}: ${v.nodes.length} e.g. ${v.nodes[0]?.target.join(" ")}`);
    expect(serious).toEqual([]);
  });
