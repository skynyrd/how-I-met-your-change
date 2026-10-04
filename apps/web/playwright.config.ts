import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";
import { ENGINE_TOKEN } from "./e2e/engine-env";

// Fixture-mode end-to-end tests (Epic 09–11). Locally the sandbox ships its own
// Chromium; set CHROMIUM to its path. CI installs Playwright's browser instead.
const PORT = Number(process.env.E2E_PORT ?? 5197);
// the real engine (`himyc open`) with a fake `claude`; needs `pnpm build:web` first
const ENGINE_PORT = Number(process.env.E2E_ENGINE_PORT ?? 5196);
const root = fileURLToPath(new URL("../../", import.meta.url));
const executablePath = process.env.CHROMIUM;

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    launchOptions: executablePath ? { executablePath } : {},
  },
  projects: [
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
      testIgnore: /(mobile|engine)\.spec\.ts/,
    },
    {
      name: "engine",
      use: { ...devices["Desktop Chrome"], baseURL: `http://127.0.0.1:${ENGINE_PORT}` },
      testMatch: /engine\.spec\.ts/,
    },
    { name: "mobile", use: { ...devices["Pixel 7"] }, testMatch: /mobile\.spec\.ts/ },
  ],
  webServer: [
    {
      command: `pnpm exec vite --port ${PORT} --strictPort`,
      url: `http://localhost:${PORT}`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command: `node ${join(root, "node_modules/tsx/dist/cli.mjs")} ${join(root, "apps/cli/src/main.ts")} open --no-open --port ${ENGINE_PORT}`,
      url: `http://127.0.0.1:${ENGINE_PORT}/`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        HIMYC_DATA_DIR: mkdtempSync(join(tmpdir(), "himyc-e2e-")),
        HIMYC_CLAUDE_BIN: join(root, "packages/fixtures/bin/smart-fake-claude.mjs"),
        HIMYC_FAKE_DELAY_MS: "400",
        HIMYC_SERVER_TOKEN: ENGINE_TOKEN,
      },
    },
  ],
});
