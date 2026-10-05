import { expect, type Page, test } from "@playwright/test";
import { engineLikeStory, fixture, MOCK_STORY, openMock, serveStory } from "./story-fixtures";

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

// The outline sidebar (UI v2) takes 240 px: these 60–70-column lines read
// side by side from a wider window than 1440 px.
const ROOMY = { width: 1920, height: 1000 };

test("each code step shows the change as before/after diff blocks", async ({ page }) => {
  await page.setViewportSize(ROOMY);
  await page.goto(`${STORY}#c-C3`);
  const block = page.getByRole("figure", { name: "src/payments/service.ts" });
  await expect(block).toBeVisible();
  await expect(block.getByText("Before", { exact: true })).toBeVisible();
  await expect(block.getByText("After", { exact: true })).toBeVisible();
  await expect(block.getByRole("button", { name: /^Note 1, line \d+$/ })).toBeVisible();
});

test("clicking a note marker opens its tooltip; Escape closes it", async ({ page }) => {
  await page.goto(`${STORY}#c-C3`);
  await page.getByRole("button", { name: /^Note 2,/ }).click();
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
  await expect(page).toHaveURL(/#c-C2(\/\d+)?$/);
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
  // the address changes before React swaps the page: until the Diff page is drawn, the
  // story's own stepper button "Charging at most once" would match below
  await expect(page.getByRole("heading", { level: 1, name: /^Diff of / })).toBeAttached();
  await page
    .getByRole("button", { name: /Charging at most once/ })
    .first()
    .click();
  await expect(page).toHaveURL(new RegExp(`${STORY}#c-C\\d(/\\d+)?$`));
  await expect(currentStep(page)).toBeVisible();
  const id = new URL(page.url()).hash.slice(1).split("/")[0];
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

test("the theme menu switches light and dark, and remembers the choice", async ({ page }) => {
  await page.goto(STORY);
  const html = page.locator("html");
  const menu = page.getByRole("button", { name: /^Theme/ });
  await menu.click();
  await expect(page.getByRole("menuitem")).toHaveCount(3); // System, Light, Dark
  await page.getByRole("menuitem", { name: "Dark" }).click();
  await expect(html).toHaveAttribute("data-theme", "dark");
  await expect(html).toHaveAttribute("data-mantine-color-scheme", "dark");
  const font = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
  expect(font).toContain("Inter");
  await page.reload();
  await expect(html).toHaveAttribute("data-theme", "dark");
  await menu.click();
  await page.getByRole("menuitem", { name: "System" }).click();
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

test("the header names the repository, also a folder with a space in its name", async ({
  page,
}) => {
  const payload = fixture("retry-idempotency");
  payload.story.source = {
    kind: "local-commit",
    repoPath: "/Users/me/code/Lunch App",
    rev: "HEAD",
  };
  await openMock(page, payload);
  const repo = page.getByRole("region", { name: "About this change" }).locator("p span").first();
  await expect(repo).toHaveText("Lunch App");
  await expect(repo).toHaveAttribute("title", "/Users/me/code/Lunch App");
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

test.describe("two panes", () => {
  test.use({ viewport: { width: 1440, height: 700 } });
  const pane = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
  const scrollTop = (page: Page, name: string) =>
    pane(page, name).evaluate((el) => Math.round(el.scrollTop));

  test("the explanation and the code scroll on their own; the page does not", async ({ page }) => {
    await page.goto(`${STORY}#c-C3`);
    await expect(tooltip(page)).toHaveAccessibleName("Note 1 of 2");
    expect(
      await page.evaluate(() => document.documentElement.scrollHeight - innerHeight),
    ).toBeLessThanOrEqual(0);
    for (const name of ["Explanation", "The change"])
      expect(
        await pane(page, name).evaluate((el) => [
          getComputedStyle(el).overflowY,
          el.scrollHeight > el.clientHeight,
        ]),
      ).toEqual(["auto", true]);

    // the wheel over the explanation scrolls only the explanation
    const box = (await pane(page, "Explanation").boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 400);
    await expect.poll(() => scrollTop(page, "Explanation")).toBeGreaterThan(0);
    expect(await scrollTop(page, "The change")).toBe(0);

    // the next note scrolls the code pane to it, not the window
    await page.keyboard.press("ArrowRight");
    await expect(tooltip(page)).toHaveAccessibleName("Note 2 of 2");
    await expect.poll(() => scrollTop(page, "The change")).toBeGreaterThan(0);
    await expect(tooltip(page)).toBeInViewport();
    expect(await page.evaluate(() => scrollY)).toBe(0);
  });

  test("the divider resizes the panes from the keyboard and is remembered", async ({ page }) => {
    await page.goto(`${STORY}#c-C3`);
    const sep = page.getByRole("separator", { name: /Resize the explanation/ });
    const width = async () => (await pane(page, "Explanation").boundingBox())!.width;
    const before = await width();
    const value = Number(await sep.getAttribute("aria-valuenow"));
    await sep.focus();
    for (let i = 0; i < 4; i++) await sep.press("ArrowRight");
    await expect.poll(width).toBeGreaterThan(before + 80);
    expect(Number(await sep.getAttribute("aria-valuenow"))).toBeGreaterThan(value);
    await expect(tooltip(page)).toHaveAccessibleName("Note 1 of 2"); // arrows did not walk notes
    await expect(sep).toHaveAttribute("aria-valuetext", /^Explanation \d+% of the width$/);
    // the keys commit a moment after the last one
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem("himyc-explain-width")))
      .not.toBeNull();
    const resized = await width();
    await page.reload();
    await expect.poll(async () => Math.abs((await width()) - resized)).toBeLessThan(2);
    await sep.dblclick(); // back to the default
    await expect.poll(async () => Math.abs((await width()) - before)).toBeLessThan(2);
  });

  test("a width remembered on another screen still leaves both panes room", async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 700 });
    const width = async () => (await pane(page, "Explanation").boundingBox())!.width;
    await page.addInitScript(() => localStorage.setItem("himyc-explain-width", "0.9"));
    await page.goto(`${STORY}#c-C3`);
    await expect.poll(width).toBeLessThanOrEqual(1100 * 0.62 + 1);
    await page.addInitScript(() => localStorage.setItem("himyc-explain-width", "0.05")); // runs after the first
    await page.reload();
    await expect.poll(width).toBeGreaterThanOrEqual(272 - 1);
  });

  test("walking the notes never leaves the active line under the stuck headers", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1100, height: 600 });
    await serveStory(page, engineLikeStory());
    await page.goto(MOCK_STORY);
    await stepper(page)
      .getByRole("button", { name: /Charging at most once/ })
      .click();
    for (const n of [1, 2, 3]) {
      if (n > 1) await page.keyboard.press("ArrowRight");
      await expect(tooltip(page)).toHaveAccessibleName(`Note ${n} of 3`);
      await expect
        .poll(() =>
          page.evaluate(() => {
            const line = document.querySelector("[data-active-line]")!.getBoundingClientRect();
            const head = document
              .querySelector("[data-active-line]")!
              .closest("figure")!
              .firstElementChild!.getBoundingClientRect();
            const top = document.querySelector("[data-pane-head]")!.getBoundingClientRect();
            return line.top >= Math.max(head.bottom, top.bottom) - 1;
          }),
        )
        .toBe(true);
      await expect(tooltip(page)).toBeInViewport();
    }
  });
});

test("the open note is a row under its line, pushing the code down", async ({ page }) => {
  await page.goto(`${STORY}#c-C3`);
  const note = tooltip(page);
  await expect(note).toHaveAccessibleName("Note 1 of 2");
  const line = page.locator("[data-active-line]");
  const [l, n] = [(await line.boundingBox())!, (await note.boundingBox())!];
  expect(n.y).toBeGreaterThanOrEqual(l.y + l.height - 1);
  const after = page.locator('[data-line="F9.H1.L16"]').last();
  expect((await after.boundingBox())!.y).toBeGreaterThanOrEqual(n.y + n.height - 1);
  // the line keeps its "added" tint; a bar and a frame mark it instead
  const tint = (sel: string) =>
    page
      .locator(sel)
      .last()
      .evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await tint("[data-active-line]")).toBe(await tint('[data-line="F9.H1.L13"]'));
  // the callout walks the notes too
  await note.getByRole("button", { name: "Next note" }).click();
  await expect(note).toHaveAccessibleName("Note 2 of 2");
  await expect(note.getByRole("button", { name: "Next note" })).toBeDisabled();
  await expect(note.getByRole("button", { name: "Close note" })).toBeFocused(); // focus follows
  await page.keyboard.press("Shift+Tab"); // Next is disabled: back to ↑ Previous
  await expect(note.getByRole("button", { name: "Previous note" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(note).toHaveAccessibleName("Note 1 of 2");
  await expect(note.getByRole("button", { name: "Previous note" })).toBeDisabled();
});

test("auto, split or unified: the reader's choice is remembered", async ({ page }) => {
  await page.setViewportSize(ROOMY);
  await page.goto(`${STORY}#c-C3`);
  const block = page.getByRole("figure", { name: "src/payments/service.ts" });
  const layout = page.getByRole("group", { name: "Diff layout" });
  const button = (name: string) => layout.getByRole("button", { name, exact: true });
  // Auto by default: these lines fit side by side at 1920 beside the outline
  await expect(button("Auto")).toHaveAttribute("aria-pressed", "true");
  await expect(block).toHaveAttribute("data-view", "split");
  await button("Unified").click();
  await expect(block).toHaveAttribute("data-view", "unified");
  await expect(block.getByText("Before", { exact: true })).toHaveCount(0);
  await expect(tooltip(page)).toBeVisible(); // the open note stays open
  await page.reload();
  await expect(page.getByRole("figure", { name: "src/payments/service.ts" })).toHaveAttribute(
    "data-view",
    "unified",
  );
  await expect(button("Unified")).toHaveAttribute("aria-pressed", "true");
  await button("Split").click();
  await expect(block).toHaveAttribute("data-view", "split");
  await page.reload();
  await expect(button("Split")).toHaveAttribute("aria-pressed", "true");
  await button("Auto").click();
  await expect(button("Auto")).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => localStorage.getItem("himyc-diff-view"))).toBeNull();
});

test.describe("a story like the engine writes", () => {
  test.beforeEach(async ({ page }) => {
    await serveStory(page, engineLikeStory());
    await page.goto(MOCK_STORY);
    await stepper(page)
      .getByRole("button", { name: /Charging at most once/ })
      .click();
  });

  test("every changed block gets a note: the change's summary when nothing else explains it", async ({
    page,
  }) => {
    const repo = page.getByRole("figure", { name: "src/db/client.ts" });
    await expect(repo).toBeVisible();
    const marker = repo.getByRole("button", { name: /^Note 3,/ });
    await expect(marker).toBeVisible();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect(tooltip(page)).toHaveAccessibleName("Note 3 of 3");
    await expect(tooltip(page)).toContainText("Summary of this change");
    await expect(tooltip(page)).toContainText(
      "Adds findByIdempotencyKey to the payments repository",
    );
    // the notes list says which notes are summaries
    await expect(
      page.getByRole("list", { name: "Notes in this step" }).getByRole("button").nth(2),
    ).toContainText("summary of this change");
  });

  test("shared indentation is stripped and long lines wrap under their own indent", async ({
    page,
  }) => {
    const block = page.getByRole("figure", { name: "src/payments/service.ts" });
    await expect(block).toContainText("indent −12");
    const first = block.locator('[data-line="F9.H1.L1"]').last();
    await expect(first).toContainText(/^\s*\d*\s*import/);
    expect(
      await first.evaluate((el) => el.lastElementChild!.textContent!.startsWith("import")),
    ).toBe(true);
    // the long line wraps inside its column, at a token boundary, with a hanging indent
    const long = block.locator("[data-line]", { hasText: "setCaptureMethod" }).last();
    const code = long.locator(":scope > span").last();
    const box = await code.evaluate((el) => {
      const s = getComputedStyle(el);
      return {
        wraps: el.getBoundingClientRect().height > Number.parseFloat(s.lineHeight) * 1.5,
        fits: el.scrollWidth <= el.clientWidth + 1,
        hang: Number.parseFloat(s.paddingLeft) > 0 && Number.parseFloat(s.textIndent) < 0,
      };
    });
    expect(box).toEqual({ wraps: true, fits: true, hang: true });
  });
});

test("reference stories explain where questions come from", async ({ page }) => {
  await page.goto(`${STORY}#c-C1`);
  await expect(page.getByRole("region", { name: "Ask about this step" })).toContainText(
    "Questions are answered by your Claude Code",
  );
});
