import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { EXPORT_TEMPLATE_SLOTS, ExportEnvelope, readExportData } from "@himyc/schema";
import { beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../../", import.meta.url));

describe("himyc export (Epic 16)", () => {
  let dir: string;
  let env: Record<string, string>;
  const himyc = (...args: string[]) =>
    spawnSync(
      process.execPath,
      [join(root, "node_modules/tsx/dist/cli.mjs"), join(root, "apps/cli/src/main.ts"), ...args],
      {
        cwd: dir,
        encoding: "utf8",
        env: { ...process.env, NO_COLOR: "1", ...env },
        timeout: 60_000,
      },
    );

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "himyc-export-cli-"));
    copyFileSync(
      join(root, "packages/fixtures/data/retry-idempotency.json"),
      join(dir, "story.json"),
    );
    // a stand-in for the built offline reader (apps/web dist/export/reader.html)
    const web = join(dir, "web");
    mkdirSync(join(web, "export"), { recursive: true });
    writeFileSync(join(web, "index.html"), "<!doctype html>");
    writeFileSync(
      join(web, "export", "reader.html"),
      `<!doctype html>\n${EXPORT_TEMPLATE_SLOTS.html}<head><title>x</title>${EXPORT_TEMPLATE_SLOTS.fonts}</head><body>${EXPORT_TEMPLATE_SLOTS.data}<script type="module">1</script></body></html>`,
    );
    env = { HIMYC_DATA_DIR: join(dir, "data"), HIMYC_WEB_ROOT: web };
  });

  it("writes Markdown, named after the repository and the change", () => {
    const r = himyc("export", "story.json", "--format", "md");
    expect(r.stderr).toContain("Wrote shop-pr482-story.md");
    expect(r.stderr).toContain("Anyone with this file can read this code.");
    expect(r.status).toBe(0);
    expect(readFileSync(join(dir, "shop-pr482-story.md"), "utf8")).toContain(
      "## 05 · Charging at most once",
    );
  });

  it("writes an offline page, and reads one back", () => {
    const r = himyc("export", "story.json", "-o", "page.html");
    expect(r.status).toBe(0);
    expect(r.stderr).toContain("Includes 11 changed files");
    const data = readExportData(readFileSync(join(dir, "page.html"), "utf8"))!;
    expect(ExportEnvelope.parse(JSON.parse(data.data)).exportedBy).toBe("cli");

    const back = himyc("export", "page.html", "--format", "json", "-o", "-");
    expect(back.status).toBe(0);
    expect(JSON.parse(back.stdout).story.id).toBe("fixture-retry-idempotency");
  });

  it("explains what it can't export", () => {
    const missing = himyc("export", "0123456789abcdef");
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("no such file");
    expect(missing.stderr).toContain("himyc ls");
    const format = himyc("export", "story.json", "--format", "pdf");
    expect(format.status).toBe(1);
    expect(format.stderr).toContain("Unknown export format");
    expect(himyc("export", "--help").stdout).toContain("--format html|md|json");
  });
});
