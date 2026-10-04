import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { bigStory, kotlinStory, openMock, SYNTH_STEP } from "./story-fixtures";

// Responsiveness of the story reader, on the built reader the engine serves
// (the development server's React is several times slower). Long tasks are
// main-thread tasks over 50 ms (PerformanceObserver "longtask").
//
// The budgets (Epic 09) hold on an idle machine. An end-to-end run shares the
// CPU with other workers, and wall-clock costs swell when it is busy, so each
// measure is the best of up to three tries (a busy moment rarely lasts), and
// its budget is scaled by how much slower a fixed piece of work runs in the
// page right then than on an idle machine (at least 1×).
const IDLE_PROBE_MS = 140;
const TRIES = 3;

// a trace snapshots the whole page at every action: on a big page that is itself a long task
test.use({ viewport: { width: 1440, height: 900 }, trace: "off" });
test.describe.configure({ mode: "serial" });

async function slowdown(page: Page): Promise<number> {
  const ms = await page.evaluate(() => {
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
  });
  return Math.min(6, Math.max(1, ms / IDLE_PROBE_MS));
}

/** A fresh page with a story served as the engine would (Paper, a given layout), watching long tasks. */
async function open(
  context: BrowserContext,
  payload: ReturnType<typeof bigStory>,
  view: "auto" | "split" | "unified" = "auto",
) {
  const page = await context.newPage();
  await page.addInitScript((v) => {
    localStorage.setItem("himyc-theme", "light");
    if (v === "auto") localStorage.removeItem("himyc-diff-view");
    else localStorage.setItem("himyc-diff-view", v);
  }, view);
  await page.addInitScript(() => {
    const w = window as unknown as { long: number[] };
    w.long = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) w.long.push(e.duration);
    }).observe({ type: "longtask", buffered: true });
  });
  await openMock(page, payload, `#${SYNTH_STEP}`);
  await expect(page.getByRole("note", { name: /^Note 1 of / })).toBeVisible();
  return page;
}

/** The long tasks so far (and forget them); entries arrive a moment after their task. */
async function longTasks(page: Page) {
  await page.waitForTimeout(200);
  return page.evaluate(() => (window as unknown as { long: number[] }).long.splice(0));
}
const total = (l: number[]) => l.reduce((a, d) => a + d, 0);

/** Measures up to TRIES times; done as soon as one try fits its (scaled) budget. */
async function withinBudget(
  measure: () => Promise<{ cost: number; budget: number; page: Page }>,
): Promise<{ cost: number; budget: number }> {
  let best = { cost: Number.POSITIVE_INFINITY, budget: 0 };
  for (let k = 0; k < TRIES; k++) {
    const { cost, budget, page } = await measure();
    const load = await slowdown(page);
    await page.close();
    if (cost <= budget * load) return { cost, budget: budget * load };
    if (cost - budget * load < best.cost - best.budget) best = { cost, budget: budget * load };
  }
  return best;
}

test("opening a step of 250 blocks stays responsive", async ({ context }) => {
  const r = await withinBudget(async () => {
    const page = await open(context, bigStory());
    await page.waitForTimeout(1500);
    const cost = total(await longTasks(page));
    expect(await page.locator("[data-line]").count()).toBeLessThanOrEqual(800);
    return { cost, budget: 1000, page };
  });
  expect(r.cost).toBeLessThanOrEqual(r.budget);
});

test("opening a Kotlin step costs little", async ({ context }) => {
  const r = await withinBudget(async () => {
    const page = await open(context, kotlinStory());
    await page.waitForTimeout(1500);
    return { cost: total(await longTasks(page)), budget: 350, page };
  });
  expect(r.cost).toBeLessThanOrEqual(r.budget);
});

test("on a big step, the divider's keys never block for long", async ({ context }) => {
  const r = await withinBudget(async () => {
    const page = await open(context, bigStory());
    await page.waitForTimeout(1500);
    await page.getByRole("separator", { name: /Resize the explanation/ }).focus();
    await longTasks(page);
    // (the keyboard, not a locator: resolving a role on a big page is itself a long task)
    for (const key of ["ArrowRight", "ArrowRight", "ArrowLeft", "ArrowRight"]) {
      await page.keyboard.press(key);
      await page.waitForTimeout(400); // each commits on its own
    }
    return { cost: Math.max(0, ...(await longTasks(page))), budget: 100, page };
  });
  expect(r.cost).toBeLessThanOrEqual(r.budget);
});

test("on a big step, switching the layout and the theme stays quick", async ({ context }) => {
  for (const [from, view] of [
    ["auto", "Split"],
    ["split", "Unified"],
    ["unified", "Auto"],
  ] as const) {
    const r = await withinBudget(async () => {
      const page = await open(context, bigStory(), from);
      await page.waitForTimeout(1500);
      await longTasks(page);
      await page.evaluate((v) => {
        [...document.querySelectorAll<HTMLButtonElement>("fieldset button")]
          .find((b) => b.textContent === v)
          ?.click();
      }, view);
      await page.waitForTimeout(800);
      return { cost: total(await longTasks(page)), budget: 300, page };
    });
    expect(r.cost, view).toBeLessThanOrEqual(r.budget);
  }

  const r = await withinBudget(async () => {
    const page = await open(context, bigStory());
    await page.waitForTimeout(1500);
    await page.getByRole("button", { name: /^Theme/ }).click();
    await longTasks(page);
    await page.evaluate(() => {
      [...document.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]")]
        .find((b) => b.textContent?.includes("Gruvbox"))
        ?.click();
    });
    await page.waitForTimeout(1200);
    return { cost: total(await longTasks(page)), budget: 200, page };
  });
  expect(r.cost).toBeLessThanOrEqual(r.budget);
});
