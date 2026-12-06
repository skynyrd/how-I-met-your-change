import AxeBuilder from "@axe-core/playwright";
import type { DirListing, SettingsResponse } from "@himyc/schema";
import { expect, type Page, test } from "@playwright/test";
import { ENGINE_TOKEN } from "./engine-env";

// Settings: where stories are saved, and what exports are called. The engine is
// shared by every engine test, so a change is answered here (PUT is intercepted)
// and never reaches its real settings.

const FOLDER = "/data/himyc/stories";

type Answer = Partial<SettingsResponse> | { status: number; error: object };

/**
 * The settings page over the engine's settings with the folder and the pattern
 * this test needs. A change is answered by `answer` and kept in `sent`, and
 * never reaches the engine.
 */
async function settingsPage(
  page: Page,
  over: { stories?: number; chosen?: string; exportName?: string; usable?: boolean } = {},
) {
  const sent: Record<string, unknown>[] = [];
  const settings = { sent, answer: (_body: Record<string, unknown>): Answer => ({}) };
  let current: SettingsResponse | undefined;
  await page.route("**/api/settings", async (route) => {
    if (route.request().method() === "GET") {
      const real = (await (await route.fetch()).json()) as SettingsResponse;
      current ??= {
        ...real,
        storiesFolder: {
          path: over.chosen ?? FOLDER,
          defaultPath: FOLDER,
          chosen: !!over.chosen,
          usable: over.usable ?? true,
          stories: over.stories ?? 0,
        },
        exportName: over.exportName ?? "{repo}-{change}-story",
      };
      return route.fulfill({ json: current });
    }
    const body = route.request().postDataJSON() as Record<string, unknown>;
    sent.push(body);
    const result = settings.answer(body);
    if ("status" in result) return route.fulfill({ status: result.status, json: result.error });
    const { moved, ...kept } = result;
    current = { ...current!, ...kept };
    return route.fulfill({ json: { ...current, ...(moved ? { moved } : {}) } });
  });
  await page.goto(`/settings#token=${ENGINE_TOKEN}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Models and stories");
  return settings;
}

const status = (page: Page) => page.getByRole("status");
const folderCard = (page: Page) => page.getByRole("region", { name: "Where stories are saved" });
const namesCard = (page: Page) => page.getByRole("region", { name: "Export file names" });

const folderOf = (path: string, stories: number, chosen = true) => ({
  path,
  defaultPath: FOLDER,
  chosen,
  usable: true,
  stories,
});

test.describe("where stories are saved", () => {
  test("shows the folder in use, and saves another, taking the stories along", async ({ page }) => {
    const settings = await settingsPage(page, { stories: 3 });
    const card = folderCard(page);
    const field = card.getByRole("textbox", { name: "Folder" });
    await expect(field).toHaveValue(FOLDER);
    await expect(card).toContainText("The default folder. 3 stories here.");
    // nothing to save until the folder changes; nothing to ask until then either
    const save = card.getByRole("button", { name: "Save folder" });
    await expect(save).toBeDisabled();
    await expect(card.getByRole("checkbox")).toHaveCount(0);
    await expect(card.getByRole("button", { name: "Use the default folder" })).toHaveCount(0);

    settings.answer = () => ({
      storiesFolder: folderOf("/Users/me/library", 3),
      moved: { moved: 3, left: 0 },
    });
    await field.fill("  /Users/me/library ");
    await expect(
      card.getByRole("checkbox", { name: "Move the 3 stories saved now to the new folder" }),
    ).toBeChecked();
    await save.click();
    await expect(status(page)).toHaveText(
      "Saved. 3 stories moved. New stories are saved in the folder.",
    );
    expect(settings.sent).toEqual([{ storiesDir: "/Users/me/library", moveStories: true }]);
    await expect(field).toHaveValue("/Users/me/library");
    await expect(card).toContainText("3 stories here. The default is /data/himyc/stories");
    await expect(save).toBeDisabled();
  });

  test("leaves the stories where they are when asked, and says they leave the library", async ({
    page,
  }) => {
    const settings = await settingsPage(page, { stories: 1 });
    const card = folderCard(page);
    settings.answer = () => ({
      storiesFolder: folderOf("/Users/me/library", 0),
      moved: { moved: 0, left: 0 },
    });
    await card.getByRole("textbox", { name: "Folder" }).fill("/Users/me/library");
    await card
      .getByRole("checkbox", { name: "Move the 1 story saved now to the new folder" })
      .uncheck();
    await card.getByRole("button", { name: "Save folder" }).click();
    await expect(status(page)).toHaveText(
      "Saved. 1 story stays in the old folder and is no longer in your library. New stories are saved in the folder.",
    );
    expect(settings.sent).toEqual([{ storiesDir: "/Users/me/library", moveStories: false }]);
  });

  test("says when a story stayed because the new folder has it", async ({ page }) => {
    const settings = await settingsPage(page, { stories: 2 });
    settings.answer = () => ({
      storiesFolder: folderOf("/Users/me/library", 3),
      moved: { moved: 1, left: 1 },
    });
    const card = folderCard(page);
    await card.getByRole("textbox", { name: "Folder" }).fill("/Users/me/library");
    await card.getByRole("button", { name: "Save folder" }).click();
    await expect(status(page)).toHaveText(
      "Saved. 1 story moved. 1 story stayed in the old folder, because the new one has it already. New stories are saved in the folder.",
    );
  });

  test("goes back to the default folder", async ({ page }) => {
    const settings = await settingsPage(page, { stories: 2, chosen: "/Users/me/library" });
    const card = folderCard(page);
    await expect(card.getByRole("textbox", { name: "Folder" })).toHaveValue("/Users/me/library");
    await expect(card).toContainText("2 stories here. The default is /data/himyc/stories");
    settings.answer = () => ({
      storiesFolder: folderOf(FOLDER, 2, false),
      moved: { moved: 2, left: 0 },
    });
    await card.getByRole("button", { name: "Use the default folder" }).click();
    await expect(status(page)).toContainText("Saved. 2 stories moved.");
    expect(settings.sent).toEqual([{ storiesDir: null, moveStories: true }]);
    await expect(card.getByRole("textbox", { name: "Folder" })).toHaveValue(FOLDER);
    await expect(card.getByRole("button", { name: "Use the default folder" })).toHaveCount(0);
  });

  test("says what is wrong with a folder, with what to do about it", async ({ page }) => {
    const settings = await settingsPage(page);
    const card = folderCard(page);
    settings.answer = () => ({
      status: 400,
      error: {
        code: "STORE_UNAVAILABLE",
        message: "himyc can't save stories in /Volumes/Backup/stories",
        hint: "You have no permission to write there.",
      },
    });
    await card.getByRole("textbox", { name: "Folder" }).fill("/Volumes/Backup/stories");
    await card.getByRole("button", { name: "Save folder" }).click();
    await expect(page.getByRole("alert")).toContainText(
      "himyc can't save stories in /Volumes/Backup/stories You have no permission to write there.",
    );
    // what was typed stays, to be fixed
    await expect(card.getByRole("textbox", { name: "Folder" })).toHaveValue(
      "/Volumes/Backup/stories",
    );
  });

  test("warns when the chosen folder can't be used now", async ({ page }) => {
    await settingsPage(page, { chosen: "/Volumes/Backup/stories", usable: false });
    const card = folderCard(page);
    await expect(card.getByRole("alert")).toContainText("This folder can't be used now");
    await expect(card).toContainText("New stories can’t be saved until it is back");
  });

  test("browses for a folder, and puts its path in the field", async ({ page }) => {
    await settingsPage(page);
    const listing = (path: string, parent: string | null, names: string[]): DirListing => ({
      path,
      parent,
      home: "/Users/me",
      isRepo: false,
      entries: names.map((name) => ({ name, path: `${path}/${name}`, isRepo: false })),
      recent: [],
    });
    await page.route("**/api/browse**", async (route) => {
      const path = new URL(route.request().url()).searchParams.get("path");
      await route.fulfill({
        json:
          path === "/Users/me/Documents"
            ? listing("/Users/me/Documents", "/Users/me", ["notes"])
            : listing("/Users/me", "/Users", ["Documents", "code"]),
      });
    });
    const card = folderCard(page);
    await card.getByRole("button", { name: "Browse…" }).click();
    const dialog = page.getByRole("dialog", { name: "Choose a folder" });
    const path = dialog.getByRole("navigation", { name: "Folder path" });
    await expect(path).toContainText("me");
    await expect(dialog.getByRole("list", { name: "Folders" }).getByRole("button")).toHaveText([
      /parent folder/,
      "Documents",
      "code",
    ]);
    await dialog.getByRole("button", { name: "Documents" }).click();
    await expect(path).toContainText("Documents");
    await expect(dialog.getByRole("button", { name: "notes" })).toBeVisible();
    await dialog.getByRole("button", { name: "Choose this folder" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(card.getByRole("textbox", { name: "Folder" })).toHaveValue("/Users/me/Documents");
    // choosing only fills the field: nothing is saved until Save folder
    await expect(card.getByRole("button", { name: "Save folder" })).toBeEnabled();
  });

  test("closes the picker without choosing", async ({ page }) => {
    const settings = await settingsPage(page);
    await page.route("**/api/browse**", (route) =>
      route.fulfill({
        json: {
          path: "/Users/me",
          parent: null,
          home: "/Users/me",
          isRepo: false,
          entries: [],
          recent: [],
        } satisfies DirListing,
      }),
    );
    const card = folderCard(page);
    await card.getByRole("button", { name: "Browse…" }).click();
    const dialog = page.getByRole("dialog", { name: "Choose a folder" });
    await expect(dialog).toContainText("No folders here.");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(card.getByRole("textbox", { name: "Folder" })).toHaveValue(FOLDER);
    expect(settings.sent).toEqual([]);
  });
});

test("the library says when the stories folder can't be used, instead of looking empty", async ({
  page,
}) => {
  let usable = false;
  await page.route("**/api/settings", async (route) => {
    let real: SettingsResponse;
    try {
      real = (await (await route.fetch()).json()) as SettingsResponse;
    } catch {
      // the reload below cancels a request still in flight (the library looks again on focus),
      // and its response is gone: nothing waits for it any more
      return;
    }
    await route
      .fulfill({
        json: {
          ...real,
          storiesFolder: {
            path: "/Volumes/Backup/stories",
            defaultPath: FOLDER,
            chosen: true,
            usable,
            stories: 0,
          },
        },
      })
      .catch(() => {}); // the same: the page went on before the answer
  });
  await page.goto(`/#token=${ENGINE_TOKEN}`);
  const notice = page
    .getByRole("alert")
    .filter({ hasText: "Your stories folder can't be used now" });
  await expect(notice).toContainText("/Volumes/Backup/stories is missing or can’t be written to");
  // the notice goes once the folder is back, when the page looks again
  usable = true;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(notice).toHaveCount(0);
  usable = false;
  await page.goto(`/#token=${ENGINE_TOKEN}`);
  await page.reload();
  await notice.getByRole("link", { name: "choose another folder in Settings" }).click();
  await expect(page).toHaveURL(/\/settings/);
});

test.describe("export file names", () => {
  test("offers names with the file each makes, and saves one at once", async ({ page }) => {
    const settings = await settingsPage(page);
    const card = namesCard(page);
    const pick = card.getByRole("combobox", { name: "File name" });
    await expect(pick).toHaveValue("{repo}-{change}-story");
    expect(await pick.locator("option").allTextContents()).toEqual([
      "Repository, change, “story” · shop-pr482-story.html",
      "Repository, change · shop-pr482.html",
      "Repository, title · shop-add-checkout-retries.html",
      "Repository, change, title · shop-pr482-add-checkout-retries.html",
      "Title · add-checkout-retries.html",
      "Date, repository, title · 2026-10-04-shop-add-checkout-retries.html",
      "Your own pattern…",
    ]);
    await expect(card).toContainText("shop-pr482-story.html");

    settings.answer = (body) => ({ exportName: body.exportName as string });
    await pick.selectOption("{repo}-{title}");
    await expect(status(page)).toHaveText(
      "Saved. The next export is named like shop-add-checkout-retries.html.",
    );
    expect(settings.sent).toEqual([{ exportName: "{repo}-{title}" }]);
    await expect(pick).toHaveValue("{repo}-{title}");
    await expect(card).toContainText(
      "For the pull request “Add checkout retries” in acme/shop: shop-add-checkout-retries.html",
    );
  });

  test("checks your own pattern as you type, and saves it with its button", async ({ page }) => {
    const settings = await settingsPage(page);
    const card = namesCard(page);
    const pick = card.getByRole("combobox", { name: "File name" });
    await expect(card.getByRole("textbox", { name: "Pattern" })).toHaveCount(0);
    await pick.selectOption({ label: "Your own pattern…" });
    const pattern = card.getByRole("textbox", { name: "Pattern" });
    const save = card.getByRole("button", { name: "Save pattern" });
    // it starts from the name in use: nothing to save yet
    await expect(pattern).toHaveValue("{repo}-{change}-story");
    await expect(save).toBeDisabled();
    // the parts, each with what it is
    await expect(card.locator("dt")).toHaveText(["{repo}", "{change}", "{title}", "{date}"]);

    await pattern.fill("{owner}-{repo}");
    await expect(card).toContainText(
      "“{owner}” is not a part of a name. The parts are {repo}, {change}, {title}, {date}.",
    );
    await expect(card).toContainText("Fix the pattern to see an example.");
    await expect(save).toBeDisabled();
    await pattern.fill("{repo}/{title}");
    await expect(card).toContainText("not “/”");
    await pattern.fill("{repo}.html");
    await expect(card).toContainText("Leave out the extension");

    settings.answer = (body) => ({ exportName: body.exportName as string });
    await pattern.fill(" {date}_{repo}-{title} ");
    await expect(card).toContainText("2026-10-04_shop-add-checkout-retries.html");
    await expect(save).toBeEnabled();
    await save.click();
    await expect(status(page)).toHaveText(
      "Saved. The next export is named like 2026-10-04_shop-add-checkout-retries.html.",
    );
    expect(settings.sent).toEqual([{ exportName: "{date}_{repo}-{title}" }]);
    // a saved pattern that isn't one of the names stays open for editing
    await expect(pick).toHaveValue("custom");
    await expect(pattern).toHaveValue("{date}_{repo}-{title}");
  });

  test("shows a saved pattern of your own", async ({ page }) => {
    await settingsPage(page, { exportName: "{title}_{date}" });
    const card = namesCard(page);
    await expect(card.getByRole("combobox", { name: "File name" })).toHaveValue("custom");
    await expect(card.getByRole("textbox", { name: "Pattern" })).toHaveValue("{title}_{date}");
    await expect(card).toContainText("add-checkout-retries_2026-10-04.html");
  });

  test("has no accessibility violations, with the pattern and the picker open", async ({
    page,
  }) => {
    await settingsPage(page, { stories: 2 });
    const card = namesCard(page);
    await card
      .getByRole("combobox", { name: "File name" })
      .selectOption({ label: "Your own pattern…" });
    await card.getByRole("textbox", { name: "Pattern" }).fill("{nope}");
    const axe = () =>
      new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa"])
        .analyze()
        .then((r) => r.violations);
    expect(await axe()).toEqual([]);
    await folderCard(page).getByRole("button", { name: "Browse…" }).click();
    await expect(page.getByRole("dialog", { name: "Choose a folder" })).toBeVisible();
    expect(await axe()).toEqual([]);
  });
});
