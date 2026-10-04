import { expect, type Page, test } from "@playwright/test";
import {
  bigStory,
  codeWrapFaults,
  kotlinStory,
  LONG_IDENTIFIER,
  openMock,
  SYNTH_STEP,
} from "./story-fixtures";

// The story reader on a phone (Pixel 7): nothing widens the page, the code
// comes before the list of notes, the header stays compact, questions about
// a note are asked in place.

const STORY = "/fixture/retry-idempotency";
const tooltip = (page: Page) => page.getByRole("note", { name: /^Note \d+ of \d+$/ });
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("long Kotlin lines and a 60-character name never widen the page", async ({ page }) => {
  await openMock(page, kotlinStory(), `#${SYNTH_STEP}`);
  await expect(tooltip(page)).toHaveAccessibleName("Note 1 of 5");
  await expect(tooltip(page)).toContainText(LONG_IDENTIFIER);
  const pager = page.getByRole("navigation", { name: "Walkthrough" });
  for (let n = 1; n <= 5; n++) {
    if (n > 1) await pager.getByRole("button", { name: "Next note →" }).click();
    await expect(tooltip(page)).toHaveAccessibleName(`Note ${n} of 5`);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await expect(pager).toBeInViewport({ ratio: 1 });
  }
  // the notes list, opened, wraps the name too
  await page.getByText("5 notes in this step").click();
  await expect(page.getByRole("list", { name: "Notes in this step" })).toContainText(
    LONG_IDENTIFIER.slice(0, 20),
  );
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

test("deep Kotlin: every line starts on its first row and breaks between names", async ({
  page,
}) => {
  await openMock(page, kotlinStory(), `#${SYNTH_STEP}`);
  await expect(page.getByRole("figure", { name: /PaymentIntentService\.kt$/ })).toHaveCount(3);
  await expect(page.locator("figure .syn-kw").first()).toBeVisible();
  expect(await codeWrapFaults(page)).toEqual({ blank: [], midName: [] });
  // indentation is drawn at half width: a 16-column Kotlin line starts well left of the middle
  const deep = page.locator("figure [data-line]", { hasText: ".setCaptureMethod(" }).first();
  const x = await deep.evaluate((line) => {
    const code = line.lastElementChild!;
    const r = document.createRange();
    const text = [...code.childNodes].find((n) => n.textContent?.includes("setCaptureMethod"))!;
    r.selectNodeContents(text);
    return r.getClientRects()[0]!.left;
  });
  expect(x).toBeLessThan(page.viewportSize()!.width * 0.4);
});

for (const [name, open] of [
  ["a big step", (page: Page) => openMock(page, bigStory(), `#${SYNTH_STEP}`)],
  ["the reference story", (page: Page) => page.goto(`${STORY}#c-C3`)],
] as const)
  test(`the code comes soon after the step's title (${name})`, async ({ page }) => {
    await open(page);
    const title = page.getByRole("heading", { level: 2 });
    await expect(title).toBeVisible();
    const figure = page.locator("main figure").first();
    await expect(figure).toBeAttached();
    const [t, f] = [(await title.boundingBox())!, (await figure.boundingBox())!];
    const vh = page.viewportSize()!.height;
    expect(f.y - t.y).toBeLessThanOrEqual(1.5 * vh);
    // the list of notes is folded under the explanation
    await expect(page.getByText(/^\d+ notes? in this step$/)).toBeVisible();
    await expect(page.getByRole("list", { name: "Notes in this step" })).toBeHidden();
  });

for (const [width, height] of [
  [390, 844],
  [768, 1024],
] as const)
  test(`the header stays compact next to a long label (${width}×${height})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(STORY);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.evaluate(() => {
      const label = document.createElement("span");
      label.textContent = "OFFLINE COPY · EXPORTED OCT 4, 2026";
      label.style.cssText =
        "font: 12px/1.6 sans-serif; letter-spacing: .12em; white-space: nowrap; text-transform: uppercase";
      document.querySelector("#start [data-head-actions]")?.replaceChildren(label);
    });
    const m = await page.evaluate(() => {
      const header = document.querySelector("#start")!.getBoundingClientRect();
      const dateline = document.querySelector("#start p")!;
      const lh = Number.parseFloat(getComputedStyle(dateline).lineHeight);
      const words = [...dateline.querySelectorAll("span")].map(
        (s) => s.getBoundingClientRect().height / lh,
      );
      return { height: header.height, wraps: Math.max(...words), width: dateline.clientWidth };
    });
    expect(m.height).toBeLessThanOrEqual(160);
    expect(m.wraps).toBeLessThan(1.5); // no part of the dateline breaks inside
    expect(m.width).toBeGreaterThanOrEqual(Math.min(288, width - 40));
  });

test("reading the explanation above the code, → goes on from the note", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 560 });
  await openMock(page, kotlinStory(), `#${SYNTH_STEP}/3`);
  await expect(tooltip(page)).toHaveAccessibleName("Note 3 of 5");
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  // no note's line is in view up here (the explanation comes first)
  expect(
    await page.evaluate(() =>
      [...document.querySelectorAll("[data-note]")].every(
        (m) => m.getBoundingClientRect().top > innerHeight,
      ),
    ),
  ).toBe(true);
  await page.keyboard.press("ArrowRight");
  await expect(tooltip(page)).toHaveAccessibleName("Note 4 of 5");
});

test("a wrapped file path keeps the file's name whole", async ({ page }) => {
  await openMock(page, kotlinStory(), `#${SYNTH_STEP}`);
  const name = page
    .getByRole("figure", { name: /PaymentIntentService\.kt$/ })
    .first()
    .locator("[data-block-head] figcaption > span:first-child > span:last-child");
  await expect(name).toHaveText("PaymentIntentService.kt");
  expect(await name.evaluate((el) => el.getClientRects().length)).toBe(1);
});

test("asking about a note happens under the note", async ({ page }) => {
  await openMock(page, kotlinStory(), `#${SYNTH_STEP}`, {
    answer: "Fake answer: counter orders are captured at once.",
  });
  const note = tooltip(page);
  await expect(note).toHaveAccessibleName("Note 1 of 5");
  await note.getByRole("button", { name: "Ask about this note →" }).click();
  const before = await page.evaluate(() => scrollY);
  const box = note.getByLabel("Your question about note 1");
  await expect(box).toBeFocused();
  await box.fill("Why capture at once?");
  await note.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(note.getByRole("list", { name: "Questions and answers" })).toContainText(
    "Fake answer: counter orders are captured at once.",
  );
  const after = await page.evaluate(() => scrollY);
  expect(Math.abs(after - before)).toBeLessThan(page.viewportSize()!.height);
  // the note's row in the list counts its answers
  await page.getByText("5 notes in this step").click();
  await expect(
    page.getByRole("list", { name: "Notes in this step" }).getByRole("button").first(),
  ).toContainText("1 answer");
});

test("the stepper's hidden steps fade at its edges", async ({ page }) => {
  await page.goto(`${STORY}#c-C3`);
  const steps = page.getByRole("navigation", { name: "Steps" });
  await expect(steps).toHaveAttribute("data-fade-left");
  await expect(steps).toHaveAttribute("data-fade-right");
});
