import { expect, type Page, test } from "@playwright/test";
import { bigStory, kotlinStory, openMock, SYNTH_STEP } from "./story-fixtures";

// Responsiveness of the story reader, on the built reader the engine serves
// (the development server's React is several times slower). Long tasks are
// main-thread tasks over 50 ms (PerformanceObserver "longtask"). The budgets
// (Epic 09) hold on an idle machine; an end-to-end run shares the CPU with
// other workers, so each budget is scaled by how much slower a fixed piece of
// work runs in the page right now than on an idle machine (at least 1×).
const IDLE_PROBE_MS = 140;

async function slowdown(page: Page): Promise<number> {
  const runs = [];
  for (let k = 0; k < 2; k++)
    runs.push(
      await page.evaluate(() => {
        const t = performance.now();
        let x = 0;
        for (let i = 0; i < 3e7; i++) x = (x + i * 7) % 1000003;
        const el = document.createElement("div");
        document.body.append(el);
        for (let i = 0; i < 2000; i++)
          el.append(Object.assign(document.createElement("span"), { textContent: `w${i} ${x}` }));
        el.getBoundingClientRect();
        el.remove();
        return performance.now() - t;
      }),
    );
  return Math.min(6, Math.max(1, Math.min(...runs) / IDLE_PROBE_MS));
}

// a trace snapshots the whole page at every action: on a big page that is itself a long task
test.use({ viewport: { width: 1440, height: 900 }, trace: "off" });
test.describe.configure({ mode: "serial" });

async function watchLongTasks(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { long: number[] };
    w.long = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) w.long.push(e.duration);
    }).observe({ type: "longtask", buffered: true });
  });
}
/** The long tasks so far (and forget them); entries arrive a moment after their task. */
const longTasks = async (page: Page) => {
  await page.waitForTimeout(200);
  return page.evaluate(() => (window as unknown as { long: number[] }).long.splice(0));
};
const total = (l: number[]) => l.reduce((a, d) => a + d, 0);

test("opening a step of 250 blocks stays responsive", async ({ page }) => {
  await watchLongTasks(page);
  await openMock(page, bigStory(), `#${SYNTH_STEP}`);
  await expect(page.getByRole("note", { name: "Note 1 of 250" })).toBeVisible();
  await page.waitForTimeout(1500);
  const spent = total(await longTasks(page));
  expect(spent).toBeLessThanOrEqual(1000 * (await slowdown(page)));
  expect(await page.locator("[data-line]").count()).toBeLessThanOrEqual(800);
});

test("opening a Kotlin step costs little", async ({ page }) => {
  await watchLongTasks(page);
  await openMock(page, kotlinStory(), `#${SYNTH_STEP}`);
  await expect(page.getByRole("note", { name: "Note 1 of 5" })).toBeVisible();
  await page.waitForTimeout(1500);
  const spent = total(await longTasks(page));
  expect(spent).toBeLessThanOrEqual(350 * (await slowdown(page)));
});

test("on a big step: the divider's keys, the layout switch and a theme stay quick", async ({
  page,
}) => {
  await watchLongTasks(page);
  await openMock(page, bigStory(), `#${SYNTH_STEP}`);
  await expect(page.getByRole("note", { name: "Note 1 of 250" })).toBeVisible();
  await page.waitForTimeout(1500);
  await page.getByRole("separator", { name: /Resize the explanation/ }).focus();
  await longTasks(page);
  // (the keyboard, not a locator: resolving a role on a big page is itself a long task)
  for (const key of ["ArrowRight", "ArrowRight", "ArrowLeft", "ArrowRight"]) {
    await page.keyboard.press(key);
    await page.waitForTimeout(400); // each commits on its own
  }
  const keys = await longTasks(page);

  const views: number[] = [];
  for (const view of ["Split", "Unified", "Auto"]) {
    await page.evaluate((v) => {
      [...document.querySelectorAll<HTMLButtonElement>("fieldset button")]
        .find((b) => b.textContent === v)
        ?.click();
    }, view);
    await page.waitForTimeout(800);
    views.push(total(await longTasks(page)));
  }

  await page.getByRole("button", { name: /^Theme/ }).click();
  await longTasks(page);
  await page.evaluate(() => {
    [...document.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]")]
      .find((b) => b.textContent?.includes("Gruvbox"))
      ?.click();
  });
  await page.waitForTimeout(1200);
  const theme = total(await longTasks(page));

  const load = await slowdown(page);
  expect(Math.max(0, ...keys)).toBeLessThanOrEqual(100 * load);
  for (const v of views) expect(v).toBeLessThanOrEqual(300 * load);
  expect(theme).toBeLessThanOrEqual(200 * load);
});
