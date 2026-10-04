import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import {
  type Browser,
  type BrowserContext,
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

/** Export through the menu and the privacy summary; returns the saved file. */
async function exportAs(page: Page, item: RegExp, expectInDialog: (string | RegExp)[] = []) {
  await page.getByRole("button", { name: "Export", exact: true }).click();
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
  await expect(page.getByText(`Saved ${download.suggestedFilename()}`)).toBeVisible();
  return file;
}

/** A fresh browser context with every network request refused (file:// only). */
async function offline(browser: Browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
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
  await expect(block.locator('[style*="--syn-kw"]').first()).toBeVisible();
  await expect(off.getByText("our side: already recorded?").first()).toBeVisible();
  // read-only: no questions box and no Export, and it says so
  await expect(off.getByText(/Ask about/)).toHaveCount(0);
  await expect(off.getByRole("button", { name: "Export", exact: true })).toHaveCount(0);
  await expect(off.getByText(/^Offline copy · exported /)).toBeVisible();
  await expect(off.getByRole("complementary", { name: "About this file" })).toContainText(
    "read-only",
  );
  // diagrams come with their layout
  await steps.getByRole("button", { name: /Big picture/ }).click();
  await expect(off.locator("svg[role=img]").first()).toBeVisible();
  // Other changes and Diff mode work too
  await steps.getByRole("button", { name: /Other changes/ }).click();
  await expect(off.locator("#other")).toContainText("pnpm-lock.yaml");
  await off.getByRole("link", { name: "Diff" }).click();
  await expect(off.getByRole("navigation", { name: "Changed files" })).toContainText("service.ts");

  const axe = await new AxeBuilder({ page: off }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual(
    [],
  );
  expect(await cspViolations(off)).toEqual([]);
  expect(offErrors).toEqual([]);
  expect(requests).toEqual([]);
  await context.close();
});

test("an offline page carries its theme's fonts, and only those (Nord: one file per weight)", async ({
  page,
  browser,
}) => {
  await page.addInitScript(() => localStorage.setItem("himyc-theme", "nord"));
  await page.goto("/fixture/retry-idempotency");
  const file = await exportAs(page, /Offline page/, ["The Nord theme"]);
  const html = readFileSync(file, "utf8");
  const fonts = /<style id="himyc-fonts">([^<]*)<\/style>/.exec(html)?.[1] ?? "";
  expect(fonts).toContain('font-family: "IBM Plex Serif"');
  expect(fonts).not.toMatch(/url\((?!data:)/); // every source is inside the file

  const { context, requests } = await offline(browser);
  const { page: off, errors } = await openOffline(context, file, "#c-C3");
  await expect(off.getByRole("figure", { name: "src/payments/service.ts" })).toBeVisible();
  await expect(off.locator("html")).toHaveAttribute("data-theme", "nord");
  // the body text is set in the embedded face, loaded from the file itself
  await expect
    .poll(() =>
      off.evaluate(() =>
        [...document.fonts].some(
          (f) => f.family.includes("IBM Plex Serif") && f.status === "loaded",
        ),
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
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const menu = page.getByRole("menu", { name: "Export the story" });
  await expect(menu.getByRole("menuitem")).toHaveCount(3);
  // fixtures aren't in the engine: no Markdown without it
  await expect(menu.getByRole("menuitem", { name: /Markdown/ })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Export", exact: true })).toBeFocused();

  // the story's keys (→ ] d) don't act behind the menu or the dialog; Tab leaves the menu
  const current = page.getByRole("navigation", { name: "Steps" }).locator('[aria-current="step"]');
  const before = (await current.textContent()) ?? "";
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  for (const key of ["ArrowRight", "]", "d", "ArrowDown"]) await page.keyboard.press(key);
  await expect(menu.getByRole("menuitem", { name: /Story data/ })).toBeFocused();
  await expect(current).toHaveText(before);
  await page.keyboard.press("Tab");
  await expect(menu).toHaveCount(0);
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("menuitem", { name: /Offline page/ }).click();
  for (const key of ["]", "j", "d"]) await page.keyboard.press(key);
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page).toHaveURL(/\/fixture\/pagination-fix(#.*)?$/);
  await expect(current).toHaveText(before);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  let downloads = 0;
  page.on("download", () => downloads++);
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("menuitem", { name: /Story data/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(downloads).toBe(0);

  const file = await exportAs(page, /Story data/, ["catalog (a local repository)"]);
  const data = JSON.parse(readFileSync(file, "utf8")) as { story: { id: string }; bundle: object };
  expect(data.story.id).toBe("fixture-pagination-fix");
  expect(data.bundle).toHaveProperty("inventory");
});

/** A two-commit repository, told by the engine with the fake claude. */
async function engineStory(request: Request): Promise<{ id: string; sha: string }> {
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
    if (job.status === "done" && job.storyId) return { id: job.storyId, sha };
    if (job.status === "failed") throw new Error("the story failed");
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("the story took too long");
}

test("stories from the engine export as Markdown and as an offline page", async ({
  page,
  browser,
  request,
}) => {
  test.setTimeout(90_000);
  const { id, sha } = await engineStory(request);
  const short = sha.slice(0, 7);
  const errors = trackErrors(page);
  await page.goto(`${ENGINE}/s/${id}#token=${ENGINE_TOKEN}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  // the story was told for HEAD: files and summaries name the commit it was
  const mdFile = await exportAs(page, /Markdown/, ["No saved questions", `commit ${short} (HEAD)`]);
  expect(mdFile.endsWith(`-${short}-story.md`)).toBe(true);
  const md = readFileSync(mdFile, "utf8");
  expect(md).toMatch(/^# /);
  expect(md).toContain("```diff");
  expect(md).toContain("+export function readA(env = process.env) {");
  expect(md).toMatch(/Generated with How I Met Your Change · written by .+ through Claude Code/);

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
  expect(errors).toEqual([]);
  const { context, requests } = await offline(browser);
  const { page: off, errors: offErrors } = await openOffline(context, file, `#${stepId}`);
  await expect(off.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(off.getByRole("figure", { name: "a.ts" })).toContainText("readA");
  const saved = off.getByRole("region", { name: "Saved questions" });
  await expect(saved).toContainText("Why read A from the environment?");
  await expect(saved).toContainText("Fake answer");
  await expect(off.getByRole("textbox")).toHaveCount(0);
  expect(await cspViolations(off)).toEqual([]);
  expect(offErrors).toEqual([]);
  expect(requests).toEqual([]);
  await context.close();
});

for (const theme of ["light", "dark", "solarized-light"]) {
  test(`the export menu and its privacy summary meet WCAG AA (${theme})`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem("himyc-theme", t), theme);
    await page.goto("/fixture/retry-idempotency");
    await page.getByRole("button", { name: "Export", exact: true }).click();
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
