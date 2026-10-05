import { expect, type Page, test } from "@playwright/test";
import { bigStory, codeWrapFaults, kotlinStory, openMock, SYNTH_STEP } from "./story-fixtures";

// The story reader at desktop sizes (1440×900 unless a test says otherwise):
// keeping the reader's place, split or unified per file, the room the code
// gets, big steps, keyboard and screen-reader use.

const STORY = "/fixture/retry-idempotency";
/** A window wide enough for split blocks beside the outline sidebar (UI v2: it takes 240 px). */
const ROOMY = { width: 1920, height: 1000 };
const tooltip = (page: Page) => page.getByRole("note", { name: /^Note \d+ of \d+$/ });
const pager = (page: Page) => page.getByRole("navigation", { name: "Walkthrough" });
const codePane = (page: Page) => page.getByRole("region", { name: "The change", exact: true });
const currentStep = (page: Page) =>
  page.getByRole("navigation", { name: "Steps" }).locator('[aria-current="step"]');

/** The open note's line is in view: below the stuck pane and file headers, above the pane's end. */
function activeLineInView(page: Page) {
  return page.evaluate(() => {
    const line = document.querySelector("[data-active-line]");
    if (!line) return false;
    const r = line.getBoundingClientRect();
    const pane = line.closest("[data-pane]")!;
    const p = pane.getBoundingClientRect();
    const head = pane.querySelector("[data-pane-head]")?.getBoundingClientRect().bottom ?? p.top;
    const file = line.closest("figure")!.querySelector("[data-block-head]")!;
    const top = Math.max(p.top, head, file.getBoundingClientRect().bottom);
    return r.top >= top - 1 && r.bottom <= p.top + pane.clientHeight + 1;
  });
}

test.describe("keeping the reader's place", () => {
  test("a closed note keeps the place: → opens the next one, ← the same one", async ({ page }) => {
    await openMock(page, kotlinStory(), `#${SYNTH_STEP}/3`);
    await expect(tooltip(page)).toHaveAccessibleName("Note 3 of 5");
    await page.keyboard.press("Escape");
    await expect(tooltip(page)).toHaveCount(0);
    await expect(pager(page).getByRole("button", { name: "Note 4 →" })).toBeVisible();
    await page.keyboard.press("ArrowRight");
    await expect(tooltip(page)).toHaveAccessibleName("Note 4 of 5");
    await page.keyboard.press("Escape");
    await page.keyboard.press("ArrowLeft");
    await expect(tooltip(page)).toHaveAccessibleName("Note 4 of 5");
    await expect(page).toHaveURL(new RegExp(`#${SYNTH_STEP}/4$`));
  });

  test("after scrolling the code, → opens a note the reader can see", async ({ page }) => {
    await openMock(page, bigStory(), `#${SYNTH_STEP}`);
    await expect(tooltip(page)).toHaveAccessibleName("Note 1 of 250");
    await codePane(page).evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
    await page.waitForTimeout(300); // the blocks near the end are drawn
    await codePane(page).evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
    await page.waitForTimeout(100);
    await page.keyboard.press("ArrowRight");
    await expect(tooltip(page)).toHaveAccessibleName(/^Note (2[3-5]\d) of 250$/);
    await expect.poll(() => activeLineInView(page)).toBe(true);
  });

  test("the address names the step and the note; a reload comes back to it", async ({ page }) => {
    await page.goto(`${STORY}#c-C3`);
    await expect(tooltip(page)).toHaveAccessibleName("Note 1 of 2");
    await page.keyboard.press("ArrowRight");
    await expect(page).toHaveURL(/#c-C3\/2$/);
    await page.goto(`${STORY}#c-C3/2`);
    await page.reload();
    await expect(tooltip(page)).toHaveAccessibleName("Note 2 of 2");
    await expect(currentStep(page)).toContainText("Charging at most once");
  });

  test("Story ⇄ Diff keeps the step and the note: d then d, and d then Back", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 640 });
    await page.goto(`${STORY}#c-C3/2`);
    await expect(tooltip(page)).toHaveAccessibleName("Note 2 of 2");
    await page.keyboard.press("d");
    await expect(page).toHaveURL(/\/diff$/);
    await expect(page.getByRole("navigation", { name: "Changed files" })).toBeVisible();
    await page.keyboard.press("d");
    await expect(currentStep(page)).toContainText("Charging at most once");
    await expect(tooltip(page)).toHaveAccessibleName("Note 2 of 2");
    await expect.poll(() => activeLineInView(page)).toBe(true);

    await page.keyboard.press("d");
    await expect(page).toHaveURL(/\/diff$/);
    await expect(page.getByRole("navigation", { name: "Changed files" })).toBeVisible();
    await page.goBack();
    await expect(currentStep(page)).toContainText("Charging at most once");
    await expect(tooltip(page)).toHaveAccessibleName("Note 2 of 2");
    await expect.poll(() => activeLineInView(page)).toBe(true);
  });

  test("crossing between one column and two panes keeps the open note in view", async ({
    page,
  }) => {
    await openMock(page, bigStory(), `#${SYNTH_STEP}/40`);
    await expect(tooltip(page)).toHaveAccessibleName("Note 40 of 250");
    const line = page.locator("[data-active-line]");
    await expect(line).toBeInViewport();
    await page.setViewportSize({ width: 800, height: 900 });
    await expect(line).toBeInViewport();
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(line).toBeInViewport();
    await expect.poll(() => activeLineInView(page)).toBe(true);
  });

  test("an address naming another note of this step opens it in view", async ({ page }) => {
    await openMock(page, bigStory(), `#${SYNTH_STEP}/30`);
    await expect(tooltip(page)).toHaveAccessibleName("Note 30 of 250");
    await expect.poll(() => activeLineInView(page)).toBe(true);
    await page.evaluate((step) => {
      location.hash = `#${step}/45`;
    }, SYNTH_STEP);
    await expect(tooltip(page)).toHaveAccessibleName("Note 45 of 250");
    await expect.poll(() => activeLineInView(page)).toBe(true);
    await expect(tooltip(page)).toBeInViewport();
  });

  test("a link to a step goes there ('See the list.')", async ({ page }) => {
    await page.goto(`${STORY}#fits`);
    await page.getByRole("link", { name: "See the list." }).click();
    await expect(currentStep(page)).toContainText("Other changes");
    await expect(page.getByRole("heading", { name: "Other changes", level: 2 })).toBeVisible();
  });
});

test.describe("split or unified, per file", () => {
  for (const [width, height] of [
    [1280, 800],
    [1440, 900],
  ] as const)
    test(`long Kotlin lines read unified, a new file in one column (${width})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await openMock(page, kotlinStory(), `#${SYNTH_STEP}`);
      const kotlin = page.getByRole("figure", { name: /PaymentIntentService\.kt$/ });
      await expect(kotlin).toHaveCount(3);
      for (const f of await kotlin.all()) await expect(f).toHaveAttribute("data-view", "unified");
      await expect(kotlin.first()).toContainText("unified · long lines");
      const fresh = page.getByRole("figure", { name: /RewardReservationCoordinator\.kt$/ });
      await expect(fresh).toHaveAttribute("data-view", "unified");
      await expect(fresh).toHaveAttribute("data-one-side", "new");
      await expect(fresh).toContainText("new file");
      // the short Dart lines read side by side where there is room (beside the
      // outline sidebar, a wider window than 1440)
      if (width === 1440) {
        await page.setViewportSize(ROOMY);
        await expect(page.getByRole("figure", { name: /lunch_order_flow\.dart$/ })).toHaveAttribute(
          "data-view",
          "split",
        );
      }
    });

  for (const [view, width] of [
    ["split", 1280],
    ["split", 1100],
    ["auto", 1280],
  ] as const)
    test(`wrapped Kotlin starts on its first row and breaks between names (${view}, ${width})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.addInitScript((v) => {
        if (v !== "auto") localStorage.setItem("himyc-diff-view", v);
      }, view);
      await openMock(page, kotlinStory(), `#${SYNTH_STEP}`);
      const kotlin = page.getByRole("figure", { name: /PaymentIntentService\.kt$/ });
      await expect(kotlin).toHaveCount(3);
      if (view === "split") await expect(kotlin.first()).toHaveAttribute("data-view", "split");
      await expect(page.locator("figure .syn-kw").first()).toBeVisible();
      expect(await codeWrapFaults(page)).toEqual({ blank: [], midName: [] });
    });

  test("in a split block no line takes more than two rows", async ({ page }) => {
    await page.setViewportSize(ROOMY);
    for (const url of [`${STORY}#c-C3`, `${STORY}#c-C2`, `${STORY}#c-C4`]) {
      await page.goto(url);
      await expect(page.locator("figure[data-view]").first()).toBeVisible();
      const worst = await page.evaluate(() => {
        let max = 0;
        for (const code of document.querySelectorAll<HTMLElement>(
          "figure[data-view=split] [data-line] > span:last-child",
        )) {
          const lh = Number.parseFloat(getComputedStyle(code).lineHeight);
          max = Math.max(max, code.getBoundingClientRect().height / lh);
        }
        return max;
      });
      expect(worst, url).toBeLessThanOrEqual(2.2);
    }
  });

  test("the reference story stays split; a new file is one column", async ({ page }) => {
    await page.setViewportSize(ROOMY);
    await page.goto(`${STORY}#c-C3`);
    await expect(page.getByRole("figure", { name: "src/payments/service.ts" })).toHaveAttribute(
      "data-view",
      "split",
    );
    await page.goto(`${STORY}#c-C1`);
    const keys = page.getByRole("figure", { name: "src/payments/keys.ts" });
    await expect(keys).toHaveAttribute("data-view", "unified");
    await expect(keys).toHaveAttribute("data-one-side", "new");
    // one column of line numbers
    expect(
      await keys
        .locator("[data-line]")
        .first()
        .evaluate((el) => el.querySelectorAll(":scope > span").length),
    ).toBe(3);
  });
});

test.describe("room for the code", () => {
  for (const theme of ["light", "dark"])
    test(`the fixed chrome leaves ≥ 28 rows of code at 1280×800 (${theme})`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.addInitScript((t) => localStorage.setItem("himyc-theme", t), theme);
      await openMock(page, kotlinStory(), `#${SYNTH_STEP}`);
      await expect(tooltip(page)).toBeVisible();
      // UI v2: the steps are a sidebar beside the code and the pager sits under the
      // explanation, so the chrome is what stands above the first row of code
      // (top bar, story header, pane toolbar, file header) and below the code pane
      const m = await page.evaluate(() => {
        const head = document.querySelector("figure [data-block-head]")!;
        const pane = document.querySelector<HTMLElement>("[data-pane=code]")!;
        const code = document.querySelector<HTMLElement>("figure [data-line] > span:last-child")!;
        const r = pane.getBoundingClientRect();
        const bottom = r.top + pane.clientHeight;
        return {
          chrome: head.getBoundingClientRect().bottom + (innerHeight - bottom),
          rows:
            (bottom - head.getBoundingClientRect().bottom) /
            Number.parseFloat(getComputedStyle(code).lineHeight),
        };
      });
      expect(m.chrome).toBeLessThanOrEqual(250);
      expect(m.rows).toBeGreaterThanOrEqual(28);
    });

  test("walking the steps never moves the divider", async ({ page }) => {
    await page.goto(`${STORY}#problem`);
    const xs = new Set<number>();
    const main = page.locator("main[data-step]");
    for (let i = 0; i < 6; i++) {
      const id = await main.getAttribute("data-step");
      // where layout puts it (offsetLeft ignores the step's sliding entrance)
      const x = await page.evaluate(() => {
        const sep = document.querySelector<HTMLElement>("[role=separator]");
        return sep ? Math.round(sep.offsetLeft) : null;
      });
      if (x !== null) xs.add(x);
      await page.keyboard.press("]");
      await expect(main).not.toHaveAttribute("data-step", id ?? "");
    }
    expect(xs.size).toBe(1);
  });

  test("the headline is one line until it is opened", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(STORY);
    const h1 = page.getByRole("heading", { level: 1 });
    const one = (await h1.boundingBox())!.height;
    expect(one).toBeLessThan(40);
    await h1.click();
    await expect(h1).toHaveAttribute("data-full");
  });
});

test.describe("a big step", () => {
  test("one header per file, a Files overview that goes to a file's first note", async ({
    page,
  }) => {
    await openMock(page, bigStory(), `#${SYNTH_STEP}`);
    await expect(tooltip(page)).toHaveAccessibleName("Note 1 of 250");
    await expect(page.locator("[data-block-head]:not([data-cont])")).toHaveCount(14);
    await expect(page.locator("[data-block-head][data-cont]").first()).toContainText(
      /⋯ \d+ unchanged lines/,
    );
    // only a file's first hunk links to the Diff view
    const first = page.locator("figure[data-block]").first();
    await expect(first.getByRole("button", { name: /^Open .* in the Diff view$/ })).toHaveCount(1);
    await expect(
      page
        .locator("figure[data-cont]")
        .first()
        .getByRole("button", { name: /Diff view/ }),
    ).toHaveCount(0);
    const files = page.getByRole("button", { name: "Files (14)" });
    await files.click();
    const panel = page.getByRole("dialog", { name: "Files in this step" });
    await expect(panel.getByRole("listitem")).toHaveCount(14);
    // its keys stay inside it
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("]");
    await expect(tooltip(page)).toHaveAccessibleName("Note 1 of 250");
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(files).toBeFocused();
    await files.click();
    await panel.getByRole("button", { name: /LunchMenuService\.kt/ }).click();
    await expect(tooltip(page)).toHaveAccessibleName("Note 13 of 250");
    await expect.poll(() => activeLineInView(page)).toBe(true);
  });

  test("three-digit notes fit their markers", async ({ page }) => {
    await openMock(page, bigStory(), `#${SYNTH_STEP}/150`);
    await expect(tooltip(page)).toHaveAccessibleName("Note 150 of 250");
    // the notes list opens at the reader's note too
    await expect(page.locator('li[data-n="150"]')).toBeInViewport();
    const fits = (sel: string) =>
      page.locator(sel).evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
    expect(await fits('button[data-note="150"]')).toBe(true);
    expect(await fits('li[data-n="150"] [data-digits]')).toBe(true);
  });

  test("starts with few drawn lines, and far jumps land on the line", async ({ page }) => {
    await openMock(page, bigStory(), `#${SYNTH_STEP}`);
    await expect(tooltip(page)).toHaveAccessibleName("Note 1 of 250");
    expect(await page.locator("[data-line]").count()).toBeLessThanOrEqual(800);
    const list = page.getByRole("list", { name: "Notes in this step" });
    for (const n of [200, 3, 150, 40, 250, 1]) {
      await list.locator(`button[data-n="${n}"]`).click();
      await expect(tooltip(page)).toHaveAccessibleName(`Note ${n} of 250`);
      await expect.poll(() => activeLineInView(page), { message: `note ${n}` }).toBe(true);
    }
  });

  test("the notes list keeps the reader's row in view while rows change height", async ({
    page,
  }) => {
    await openMock(page, bigStory(), `#${SYNTH_STEP}/150`);
    await expect(tooltip(page)).toHaveAccessibleName("Note 150 of 250");
    const row = page.locator('li[data-n="150"]');
    await expect(row).toBeInViewport({ ratio: 1 });
    // rows grow after the list was placed (late fonts, an answer count)
    await page.addStyleTag({ content: "[data-note-list] button { padding-bottom: 2.5rem }" });
    await expect
      .poll(() =>
        row.evaluate((li) => {
          const box = li.closest("[data-note-list]")!.parentElement!.getBoundingClientRect();
          const r = li.getBoundingClientRect();
          return r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
        }),
      )
      .toBe(true);
  });

  test("the window itself never scrolls in the two-pane layout", async ({ page }) => {
    await openMock(page, bigStory(), `#${SYNTH_STEP}`);
    await expect(tooltip(page)).toBeVisible();
    const overflow = () =>
      page.evaluate(() => document.scrollingElement!.scrollHeight - innerHeight);
    expect(await overflow()).toBeLessThanOrEqual(0);
    // the step's question box (visually hidden labels) at the end of a long explanation
    await page.getByRole("textbox", { name: /Your question about/ }).focus();
    expect(await overflow()).toBeLessThanOrEqual(0);
    expect(await page.evaluate(() => scrollY)).toBe(0);
  });

  test("stepping through notes moves only the notes list, never the explanation", async ({
    page,
  }) => {
    await openMock(page, bigStory(), `#${SYNTH_STEP}`);
    await expect(tooltip(page)).toHaveAccessibleName("Note 1 of 250");
    const explain = page.getByRole("region", { name: "Explanation", exact: true });
    const before = await explain.evaluate((el) => el.scrollTop);
    for (let i = 0; i < 10; i++) await page.keyboard.press("ArrowRight");
    await expect(tooltip(page)).toHaveAccessibleName("Note 11 of 250");
    await page.waitForTimeout(300);
    expect(await explain.evaluate((el) => el.scrollTop)).toBe(before);
    await expect(page.getByText("Notes · 11 of 250")).toBeVisible();
    await expect(page.locator('li[data-n="11"]')).toBeInViewport();
  });
});

test.describe("keyboard and screen readers", () => {
  test("crossing a step moves the focus to its title; the status says where we are", async ({
    page,
  }) => {
    await page.goto(`${STORY}#c-C3`);
    await expect(tooltip(page)).toBeVisible();
    await page.keyboard.press("ArrowRight");
    await expect(page.locator("p[role=status]")).toContainText("Note 2 of 2, service.ts:");
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("heading", { level: 2 })).toBeFocused();
    await expect(page.locator("p[role=status]")).toContainText(/^Step 6 of 8: /);
  });

  test("× and Escape give the focus back to the note's marker", async ({ page }) => {
    await page.goto(`${STORY}#c-C3`);
    await expect(tooltip(page)).toHaveAccessibleName("Note 1 of 2");
    await tooltip(page).getByRole("button", { name: "Close note" }).click();
    await expect(page.getByRole("button", { name: /^Note 1,/ })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(tooltip(page)).toHaveAccessibleName("Note 1 of 2");
    await page.keyboard.press("Escape");
    await expect(tooltip(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Note 1,/ })).toBeFocused();
  });

  test("from the step title to the pager in at most 30 Tab presses", async ({ page }) => {
    await openMock(page, bigStory(), `#${SYNTH_STEP}`);
    await expect(tooltip(page)).toBeVisible();
    await page.getByRole("heading", { level: 2 }).focus();
    let presses = 0;
    for (; presses < 60; presses++) {
      await page.keyboard.press("Tab");
      const inPager = await page.evaluate(
        () => !!document.activeElement?.closest("nav[aria-label=Walkthrough]"),
      );
      if (inPager) break;
    }
    expect(presses + 1).toBeLessThanOrEqual(30);
  });

  for (const [width, height] of [
    [1024, 768],
    [640, 400],
  ] as const)
    test(`no focused element hides under the stuck bars (${width}×${height})`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto(`${STORY}#c-C3`);
      await expect(tooltip(page)).toBeVisible();
      const hidden: string[] = [];
      for (let i = 0; i < 70; i++) {
        await page.keyboard.press("Tab");
        const r = await page.evaluate(() => {
          const el = document.activeElement as HTMLElement | null;
          if (!el || el === document.body) return null;
          const b = el.getBoundingClientRect();
          if (b.width < 2 || b.height < 2 || b.bottom < 0 || b.top > innerHeight) return null;
          const pts = [
            [b.left + b.width / 2, b.top + b.height / 2],
            [b.left + 2, b.top + 2],
            [b.right - 2, b.bottom - 2],
            [b.left + 2, b.bottom - 2],
            [b.right - 2, b.top + 2],
          ];
          const seen = pts.some(([x, y]) => {
            if (x! < 0 || y! < 0 || x! > innerWidth || y! > innerHeight) return false;
            const top = document.elementFromPoint(x!, y!);
            return !!top && (el.contains(top) || top.contains(el));
          });
          return seen
            ? null
            : `${el.tagName} ${el.getAttribute("aria-label") ?? el.textContent?.slice(0, 30)}`;
        });
        if (r) hidden.push(r);
      }
      expect(hidden).toEqual([]);
    });

  test("under reduced motion, moving to a note does not glide", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 1280, height: 560 });
    await openMock(page, kotlinStory(), `#${SYNTH_STEP}`);
    await expect(tooltip(page)).toHaveAccessibleName("Note 1 of 5");
    await page.waitForTimeout(200);
    const frames = await page.evaluate(async () => {
      const pane = document.querySelector<HTMLElement>("[data-pane=code]")!;
      dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
      const tops: number[] = [];
      for (let i = 0; i < 6; i++) {
        await new Promise((r) => requestAnimationFrame(r));
        tops.push(Math.round(pane.scrollTop));
      }
      return tops;
    });
    // it may settle once in the first frames, then it stays put
    expect(new Set(frames.slice(2)).size).toBe(1);
    expect(frames.at(-1)).toBeGreaterThan(0);
  });
});
