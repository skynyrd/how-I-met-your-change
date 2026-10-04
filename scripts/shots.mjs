// Visual QA helper: node scripts/shots.mjs <baseUrl> <outDir> [scenario...]
import { chromium } from "@playwright/test";

const [base = "http://localhost:5199", out = "shots", ...only] = process.argv.slice(2);
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM ?? "/opt/pw-browsers/chromium-1194/chrome-linux/chrome",
});
const errors = [];

async function shot(
  name,
  url,
  { width = 1440, height = 900, dark = false, scrollTo, full = false, after } = {},
) {
  if (only.length && !only.includes(name)) return;
  const page = await browser.newPage({
    viewport: { width, height },
    colorScheme: dark ? "dark" : "light",
  });
  page.on("console", (m) => m.type() === "error" && errors.push(`${name}: ${m.text()}`));
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(base + url, { waitUntil: "networkidle" });
  await page.waitForTimeout(600);
  if (scrollTo) {
    await page.evaluate(
      (sel) => document.querySelector(sel)?.scrollIntoView({ block: "start" }),
      scrollTo,
    );
    await page.waitForTimeout(900);
  }
  if (after) await after(page);
  await page.screenshot({ path: `${out}/${name}.png`, fullPage: full });
  await page.close();
}

await shot("problem", "/fixture/retry-idempotency");
await shot("solution", "/fixture/retry-idempotency#solution");
await shot("c1", "/fixture/retry-idempotency#c-C1");
await shot("c3", "/fixture/retry-idempotency#c-C3");
await shot("c3-note2", "/fixture/retry-idempotency#c-C3", {
  after: async (p) => {
    await p.keyboard.press("ArrowRight");
    await p.waitForTimeout(500);
  },
});
await shot("fits", "/fixture/retry-idempotency#fits");
await shot("other", "/fixture/retry-idempotency#other");
await shot("dark-c3", "/fixture/retry-idempotency#c-C3", { dark: true });
await shot("diff", "/fixture/retry-idempotency/diff#ref=R7");
await shot("pagination", "/fixture/pagination-fix#c-C1");
await shot("partial", "/fixture/retry-idempotency-partial");
await shot("mobile", "/fixture/retry-idempotency#c-C3", { width: 390, height: 844 });
await shot("home", "/");
await shot("specimen", "/specimen", { full: true });

await browser.close();
if (errors.length) {
  console.log(`console errors:\n${[...new Set(errors)].join("\n")}`);
  process.exitCode = 1;
} else console.log("no console errors");
