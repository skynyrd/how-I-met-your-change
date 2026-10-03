import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dataDir, Store } from "../src";

describe("store", () => {
  it("resolves platform data dirs", () => {
    expect(dataDir({ HIMYC_DATA_DIR: "/x" })).toBe("/x");
    expect(dataDir({ HOME: "/h" }, "linux")).toBe("/h/.local/share/how-i-met-your-change");
    expect(dataDir({ HOME: "/h", XDG_DATA_HOME: "/d" }, "linux")).toBe("/d/how-i-met-your-change");
    expect(dataDir({ HOME: "/h" }, "darwin")).toBe(
      "/h/Library/Application Support/how-i-met-your-change",
    );
    expect(dataDir({ HOME: "/h", APPDATA: "C:/A" }, "win32")).toBe(
      join("C:/A", "how-i-met-your-change"),
    );
  });

  it("caches stages and remembers consent, privately", async () => {
    const root = mkdtempSync(join(tmpdir(), "himyc-store-"));
    const store = new Store(root);
    const cache = store.stageCache();
    expect(await cache.get("abcdef")).toBeUndefined();
    await cache.set("abcdef", { value: 1 });
    expect(await cache.get("abcdef")).toEqual({ value: 1 });
    if (process.platform !== "win32")
      expect(statSync(join(root, "stages", "ab", "abcdef.json")).mode & 0o077).toBe(0);
    expect(store.hasConsent("o/r", "claude-code-cli")).toBe(false);
    store.recordConsent("o/r", "claude-code-cli");
    expect(new Store(root).hasConsent("o/r", "claude-code-cli")).toBe(true);
  });
});
