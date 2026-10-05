import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import {
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  devices,
  expect,
  type Page,
  type APIRequestContext as Request,
  test,
} from "@playwright/test";
import { ENGINE_TOKEN } from "./engine-env";

// Export (Epic 16). Needs `pnpm build:web` first: the offline reader template
// is dist/export/reader.html (the dev server reads it as text, the engine serves it).

const ENGINE = `http://127.0.0.1:${process.env.E2E_ENGINE_PORT ?? 5196}`;
const BUDGET = 3 * 1024 * 1024; // a medium story stays under 3 MB (D16.3)

function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

const exportButton = (page: Page) => page.getByRole("button", { name: "Export", exact: true });
/** "Downloading …", under the Export button. */
const exportStatus = (page: Page) => exportButton(page).locator("..").getByRole("status");

/** Export through the menu and the privacy summary; returns the saved file. */
async function exportAs(page: Page, item: RegExp, expectInDialog: (string | RegExp)[] = []) {
  await exportButton(page).click();
  await page.getByRole("menuitem", { name: item }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Anyone with this file can read this code.");
  for (const text of expectInDialog) await expect(dialog).toContainText(text);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    dialog.getByRole("button", { name: "Export", exact: true }).click(),
  ]);
  const file = join(mkdtempSync(join(tmpdir(), "himyc-export-")), download.suggestedFilename());
  await download.saveAs(file);
  await expect(dialog).toHaveCount(0);
  await expect(exportStatus(page)).toHaveText(
    new RegExp(`^Downloading ${download.suggestedFilename().replace(/\./g, "\\.")} \\(`),
  );
  return file;
}

/** A fresh browser context with every network request refused (file:// only). */
async function offline(browser: Browser, options: BrowserContextOptions = {}) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    ...options,
  });
  const requests: string[] = [];
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("file:")) return route.continue();
    requests.push(url);
    return route.abort();
  });
  await context.addInitScript(() => {
    const w = window as unknown as { cspViolations: string[] };
    w.cspViolations = [];
    document.addEventListener("securitypolicyviolation", (e) =>
      w.cspViolations.push(`${e.violatedDirective} ${e.blockedURI}`),
    );
  });
  return { context, requests };
}

async function openOffline(context: BrowserContext, file: string, hash = "") {
  const page = await context.newPage();
  const errors = trackErrors(page);
  page.on("request", (r) => {
    if (!r.url().startsWith("file:")) errors.push(`request: ${r.url()}`);
  });
  await page.goto(`${pathToFileURL(file).href}${hash}`);
  return { page, errors };
}

const cspViolations = (page: Page) =>
  page.evaluate(() => (window as unknown as { cspViolations: string[] }).cspViolations);

const offlineMark = (page: Page) => page.getByRole("button", { name: /^Offline copy/ });
const aboutFile = (page: Page) => page.getByRole("dialog", { name: "About this file" });

/** How much of the dateline row the menu (or the Offline mark) takes, at most. */
const rowShare = (control: ReturnType<Page["getByRole"]>) =>
  control.evaluate((el) => {
    const wrap = el.parentElement!.getBoundingClientRect();
    const row = el.closest("#start")!.firstElementChild!.getBoundingClientRect();
    return wrap.width / row.width;
  });

test("a story exports as one offline page that reads without any network", async ({
  page,
  browser,
}) => {
  const errors = trackErrors(page);
  await page.goto("/fixture/retry-idempotency");
  const file = await exportAs(page, /Offline page/, [
    "acme/shop on GitHub",
    "11 changed files and 1 unchanged file",
    "shop-pr482-story.html",
    "Light, the theme on your screen now (System)",
  ]);
  expect(file.endsWith("shop-pr482-story.html")).toBe(true);
  expect(statSync(file).size).toBeLessThan(BUDGET);
  expect(errors).toEqual([]);

  const html = readFileSync(file, "utf8");
  expect(html).toContain("Content-Security-Policy");
  expect(html).not.toMatch(/<script[^>]+src=|<link[^>]+stylesheet/); // nothing to fetch

  const { context, requests } = await offline(browser);
  const { page: off, errors: offErrors } = await openOffline(context, file, "#c-C3");
  await expect(off.getByRole("heading", { level: 1 })).toContainText("idempotency key");
  const steps = off.getByRole("navigation", { name: "Steps" });
  await expect(steps.locator('[aria-current="step"]')).toContainText("Charging at most once");
  // the split diff with its notes, highlighted from precomputed tokens
  const block = off.getByRole("figure", { name: "src/payments/service.ts" });
  await expect(block).toBeVisible();
  await expect(block).toContainText("idempotencyKey(order)");
  await expect(block.locator(".syn-kw").first()).toBeVisible();
  await expect(off.getByText("our side: already recorded?").first()).toBeVisible();
  // read-only: no questions box and no Export; the Offline copy mark says what it is
  await expect(off.getByText(/Ask about/)).toHaveCount(0);
  await expect(exportButton(off)).toHaveCount(0);
  await expect(offlineMark(off)).toHaveText(/^Offline copy · exported /);
  await expect(aboutFile(off)).toHaveCount(0);
  await offlineMark(off).click();
  await expect(aboutFile(off)).toContainText("read-only", { ignoreCase: true });
  await expect(aboutFile(off)).toContainText("Written by hand.");
  await expect(aboutFile(off)).toContainText("Anyone with this file can read the code in it.");
  await off.getByRole("heading", { level: 1 }).click();
  await expect(aboutFile(off)).toHaveCount(0);
  // diagrams come with their layout
  await steps.getByRole("button", { name: /Big picture/ }).click();
  await expect(off.locator("svg[role=img]").first()).toBeVisible();
  // Other changes and Diff mode work too
  await steps.getByRole("button", { name: /Other changes/ }).click();
  await expect(off.locator("#other")).toContainText("pnpm-lock.yaml");
  await off.getByRole("link", { name: "Diff" }).click();
  await expect(off.getByRole("navigation", { name: "Changed files" })).toContainText("service.ts");
  // the Diff page keeps its note at the end
  await expect(off.getByRole("complementary", { name: "About this file" })).toContainText(
    "read-only",
  );

  const axe = await new AxeBuilder({ page: off }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual(
    [],
  );
  expect(await cspViolations(off)).toEqual([]);
  expect(offErrors).toEqual([]);
  expect(requests).toEqual([]);
  await context.close();
});

test("the offline page fills the window, its note opens with Enter, Back leaves Diff mode", async ({
  page,
  browser,
}) => {
  await page.goto("/fixture/retry-idempotency");
  const file = await exportAs(page, /Offline page/);
  const { context, requests } = await offline(browser, { viewport: { width: 1280, height: 800 } });
  const { page: off, errors } = await openOffline(context, file, "#c-C3");
  await expect(off.getByRole("figure", { name: "src/payments/service.ts" })).toBeVisible();
  // the full-window reader: nothing below it, the page itself doesn't scroll
  expect(await off.evaluate(() => document.documentElement.scrollHeight)).toBe(800);
  await off.mouse.move(400, 90);
  await off.mouse.wheel(0, 800);
  await off.waitForTimeout(200);
  expect(await off.evaluate(() => scrollY)).toBe(0);

  // the note about the file, by keyboard: Enter opens it, Escape closes it (not the story's note)
  const tooltip = off.getByRole("note", { name: /^Note \d+ of \d+$/ });
  await expect(tooltip).toHaveAccessibleName("Note 1 of 2");
  await offlineMark(off).focus();
  await off.keyboard.press("Enter");
  await expect(aboutFile(off)).toBeVisible();
  await expect(aboutFile(off)).toBeFocused();
  await off.keyboard.press("Escape");
  await expect(aboutFile(off)).toHaveCount(0);
  await expect(offlineMark(off)).toBeFocused();
  await expect(tooltip).toHaveAccessibleName("Note 1 of 2");

  // story → Diff → Back: the same step; Forward: Diff again
  const current = off.getByRole("navigation", { name: "Steps" }).locator('[aria-current="step"]');
  await expect(current).toContainText("Charging at most once");
  await off.getByRole("link", { name: "Diff" }).click();
  await expect(off.getByRole("navigation", { name: "Changed files" })).toBeVisible();
  await expect.poll(() => off.evaluate(() => location.hash)).toBe("#diff");
  await off.goBack();
  await expect(current).toContainText("Charging at most once");
  await expect(off.getByRole("figure", { name: "src/payments/service.ts" })).toBeVisible();
  await off.goForward();
  await expect(off.getByRole("navigation", { name: "Changed files" })).toBeVisible();
  // and back by the Story link: still the same step
  await off.getByRole("link", { name: "Story", exact: true }).click();
  await expect(current).toContainText("Charging at most once");

  expect(errors).toEqual([]);
  expect(requests).toEqual([]);
  await context.close();
});

test("on a phone the Offline copy note opens with a tap and the mark stays small", async ({
  page,
  browser,
}) => {
  await page.goto("/fixture/retry-idempotency");
  const file = await exportAs(page, /Offline page/);
  const { context } = await offline(browser, { ...devices["Pixel 7"] });
  const { page: off, errors } = await openOffline(context, file);
  await expect(offlineMark(off)).toHaveText(/^offline copy$/i, { useInnerText: true });
  expect(await rowShare(offlineMark(off))).toBeLessThanOrEqual(0.5);
  await offlineMark(off).tap();
  await expect(aboutFile(off)).toBeVisible();
  await expect(aboutFile(off)).toBeInViewport({ ratio: 1 });
  // a tap anywhere else closes it
  await off.touchscreen.tap(20, 700);
  await expect(aboutFile(off)).toHaveCount(0);
  expect(errors).toEqual([]);
  await context.close();
});

test("an offline page offers System, Light and Dark, and keeps the choice", async ({
  page,
  browser,
}) => {
  await page.goto("/fixture/retry-idempotency");
  const file = await exportAs(page, /Offline page/);
  const { context } = await offline(browser);
  const { page: off } = await openOffline(context, file);
  await expect(off.locator("html")).toHaveAttribute("data-theme", "light"); // as exported
  await off.getByRole("button", { name: /^Theme · / }).click();
  const items = off.getByRole("menu").getByRole("menuitem");
  await expect(items).toHaveCount(3);
  await expect(items.nth(0)).toHaveAccessibleName("System");
  await expect(items.nth(1)).toHaveAccessibleName("Light");
  await expect(items.nth(2)).toHaveAccessibleName("Dark");
  await items.nth(2).click();
  await expect(off.locator("html")).toHaveAttribute("data-theme", "dark");
  await off.reload();
  await expect(off.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(off.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(off.getByRole("button", { name: /^Theme · / })).toHaveAccessibleName("Theme · Dark");
  await context.close();
});

test("an offline page carries its fonts inside, and opens in the exported scheme", async ({
  page,
  browser,
}) => {
  await page.addInitScript(() => localStorage.setItem("himyc-theme", "dark"));
  await page.goto("/fixture/retry-idempotency");
  const file = await exportAs(page, /Offline page/, ["Dark, the theme on your screen now"]);
  const html = readFileSync(file, "utf8");
  const fonts = /<style id="himyc-fonts">([^<]*)<\/style>/.exec(html)?.[1] ?? "";
  expect(fonts).toContain("Inter Variable");
  expect(fonts).toContain("JetBrains Mono Variable");
  expect(fonts).not.toMatch(/url\((?!data:)/); // every source is inside the file

  const { context, requests } = await offline(browser);
  const { page: off, errors } = await openOffline(context, file, "#c-C3");
  await expect(off.getByRole("figure", { name: "src/payments/service.ts" })).toBeVisible();
  await expect(off.locator("html")).toHaveAttribute("data-theme", "dark");
  // the body text is set in the embedded face, loaded from the file itself
  await expect
    .poll(() =>
      off.evaluate(() =>
        [...document.fonts].some((f) => f.family.includes("Inter") && f.status === "loaded"),
      ),
    )
    .toBe(true);
  expect(await cspViolations(off)).toEqual([]);
  expect(errors).toEqual([]);
  expect(requests).toEqual([]);
  await context.close();
});

test("the export menu offers what this story can do, and Cancel writes nothing", async ({
  page,
}) => {
  await page.goto("/fixture/pagination-fix");
  await exportButton(page).click();
  const menu = page.getByRole("menu", { name: "Export the story" });
  await expect(menu.getByRole("menuitem")).toHaveCount(3);
  // a built-in example isn't in the engine: no Markdown, and it says why
  await expect(menu.getByRole("menuitem", { name: /Markdown/ })).toBeDisabled();
  await expect(menu.getByRole("menuitem", { name: /Markdown/ })).toContainText(
    "Only for stories himyc told; this is a built-in example.",
  );
  await expect(menu.getByRole("menuitem", { name: /Story data/ })).toContainText(
    "for tools or to open again with himyc",
  );
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(exportButton(page)).toBeFocused();

  // the story's keys (→ ] d) don't act behind the menu or the dialog; Tab leaves the menu
  const current = page.getByRole("navigation", { name: "Steps" }).locator('[aria-current="step"]');
  const before = (await current.textContent()) ?? "";
  await exportButton(page).click();
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  for (const key of ["ArrowRight", "]", "d", "ArrowDown"]) await page.keyboard.press(key);
  await expect(menu.getByRole("menuitem", { name: /Story data/ })).toBeFocused();
  await expect(current).toHaveText(before);
  await page.keyboard.press("Tab");
  await expect(menu).toHaveCount(0);
  await exportButton(page).click();
  await page.getByRole("menuitem", { name: /Offline page/ }).click();
  // the dialog starts at its title (it opens at its top at any zoom)
  await expect(page.getByRole("heading", { name: "Export an offline page" })).toBeFocused();
  for (const key of ["]", "j", "d"]) await page.keyboard.press(key);
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page).toHaveURL(/\/fixture\/pagination-fix(#.*)?$/);
  await expect(current).toHaveText(before);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  let downloads = 0;
  page.on("download", () => downloads++);
  await exportButton(page).click();
  await page.getByRole("menuitem", { name: /Story data/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(downloads).toBe(0);

  // the story data says what else it carries; the button doesn't move for the status
  const x = (await exportButton(page).boundingBox())!.x;
  const file = await exportAs(page, /Story data/, [
    "catalog (a local repository)",
    /Saved questions\s*Not included/,
    "The repository's path on this computer",
  ]);
  expect((await exportButton(page).boundingBox())!.x).toBe(x);
  const data = JSON.parse(readFileSync(file, "utf8")) as { story: { id: string }; bundle: object };
  expect(data.story.id).toBe("fixture-pagination-fix");
  expect(data.bundle).toHaveProperty("inventory");
  // "Downloading …" goes after a few seconds
  await expect(exportStatus(page)).toHaveText("", { timeout: 10_000 });
});

test("on a phone the Export menu takes at most half the dateline row", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.goto("/fixture/retry-idempotency");
  await exportAs(page, /Story data/);
  expect(await rowShare(exportButton(page))).toBeLessThanOrEqual(0.5);
  await context.close();
});

/** A two-commit repository, told by the engine with the fake claude. */
async function engineStory(request: Request): Promise<{ id: string; sha: string; dir: string }> {
  const dir = mkdtempSync(join(tmpdir(), "himyc-e2e-export-"));
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=E2E", "-c", "user.email=e2e@example.com", ...args], {
      cwd: dir,
    });
  git("init", "-q");
  writeFileSync(join(dir, "a.ts"), "export const a = 1;\n");
  git("add", ".");
  git("commit", "-qm", "base");
  writeFileSync(
    join(dir, "a.ts"),
    "export function readA(env = process.env) {\n  return Number(env.A ?? 1);\n}\n\nexport const a = readA();\n",
  );
  git("commit", "-qam", "Make a configurable");
  const sha = git("rev-parse", "HEAD").toString().trim();
  const headers = { authorization: `Bearer ${ENGINE_TOKEN}` };
  const created = await request.post(`${ENGINE}/api/stories`, { headers, data: { input: dir } });
  const { jobId } = (await created.json()) as { jobId: string };
  for (let i = 0; i < 300; i++) {
    const job = (await (await request.get(`${ENGINE}/api/jobs/${jobId}`, { headers })).json()) as {
      status: string;
      storyId?: string;
    };
    if (job.status === "needs-consent")
      await request.post(`${ENGINE}/api/jobs/${jobId}/consent`, {
        headers,
        data: { accept: true },
      });
    if (job.status === "done" && job.storyId) return { id: job.storyId, sha, dir };
    if (job.status === "failed") throw new Error("the story failed");
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("the story took too long");
}

test("an export is named after the file names chosen in Settings", async ({ page, request }) => {
  test.setTimeout(90_000);
  const { id } = await engineStory(request);
  // the shared engine's own settings stay as they are: this page is told another pattern
  await page.route(`${ENGINE}/api/settings`, async (route) => {
    const real = await (await route.fetch()).json();
    await route.fulfill({ json: { ...real, exportName: "{repo}-{title}" } });
  });
  await page.goto(`${ENGINE}/s/${id}#token=${ENGINE_TOKEN}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  // the folder's name, then the title of the change (a commit's subject)
  const name = /^himyc-e2e-export-[a-z0-9]+-make-a-configurable\.md$/;
  const file = await exportAs(page, /Markdown/, [
    /himyc-e2e-export-[a-z0-9]+-make-a-configurable\.md/,
  ]);
  expect(basename(file)).toMatch(name);
  await expect(exportStatus(page)).toContainText(/^Downloading himyc-e2e-export-/);
});

test("stories from the engine export as Markdown and as an offline page", async ({
  page,
  browser,
  request,
}) => {
  test.setTimeout(90_000);
  const { id, sha, dir } = await engineStory(request);
  const short = sha.slice(0, 7);
  const errors = trackErrors(page);
  await page.goto(`${ENGINE}/s/${id}#token=${ENGINE_TOKEN}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  // the story was told for HEAD: files and summaries name the commit it was;
  // the dialog measures the Markdown against GitHub's limit before it is written
  const mdFile = await exportAs(page, /Markdown/, [
    "No saved questions",
    `commit ${short} (HEAD)`,
    /\d[\d,]* characters · fits a pull request description/,
  ]);
  expect(mdFile.endsWith(`-${short}-story.md`)).toBe(true);
  const md = readFileSync(mdFile, "utf8");
  expect(md).toMatch(/^# /);
  expect(md).toContain("```diff");
  expect(md).toContain("+export function readA(env = process.env) {");
  const by = /Generated with How I Met Your Change · written by (.+?), through Claude Code/.exec(
    md,
  )?.[1];
  expect(by).toBeTruthy();
  expect(md).not.toContain("your Claude Code");

  // a saved question travels with the offline page, read-only
  const headers = { authorization: `Bearer ${ENGINE_TOKEN}` };
  const step = page.getByRole("navigation", { name: "Steps" }).getByRole("button").nth(2);
  await step.click();
  const stepId = await page.locator("main[data-step]").getAttribute("data-step");
  await request.post(`${ENGINE}/api/stories/${id}/questions`, {
    headers,
    data: { question: "Why read A from the environment?", stepId },
  });
  await expect
    .poll(
      async () =>
        (await (await request.get(`${ENGINE}/api/stories/${id}/questions`, { headers })).json())
          .length,
    )
    .toBe(1);

  const file = await exportAs(page, /Offline page/, [
    /a local repository/,
    "Include 1 saved question",
  ]);
  expect(file.endsWith(`-${short}-story.html`)).toBe(true);
  // the repository's place on this computer stays here
  expect(readFileSync(file, "utf8")).not.toContain(dir);
  expect(errors).toEqual([]);
  const { context, requests } = await offline(browser);
  const { page: off, errors: offErrors } = await openOffline(context, file, `#${stepId}`);
  await expect(off.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(off.getByRole("figure", { name: "a.ts" })).toContainText("readA");
  const saved = off.getByRole("region", { name: "Saved questions" });
  await expect(saved).toContainText("Why read A from the environment?");
  await expect(saved).toContainText("Fake answer");
  await expect(off.getByRole("textbox")).toHaveCount(0);
  // the offline page names the same models, in the same order, as the Markdown
  await offlineMark(off).click();
  await expect(aboutFile(off)).toContainText(`Written by ${by}.`);
  expect(await cspViolations(off)).toEqual([]);
  expect(offErrors).toEqual([]);
  expect(requests).toEqual([]);
  await context.close();
});

for (const theme of ["light", "dark"]) {
  test(`the export menu and its privacy summary meet WCAG AA (${theme})`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem("himyc-theme", t), theme);
    await page.goto("/fixture/retry-idempotency");
    await exportButton(page).click();
    const axe = () =>
      new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa"])
        .analyze()
        .then((r) => r.violations);
    expect(await axe()).toEqual([]);
    await page.getByRole("menuitem", { name: /Offline page/ }).click();
    await expect(page.getByRole("dialog")).toContainText("Anyone with this file");
    expect(await axe()).toEqual([]);
  });
}
