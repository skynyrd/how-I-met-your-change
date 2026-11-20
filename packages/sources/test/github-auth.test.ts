import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ghAuthToken, gitAuthHeader, redact, TokenChain } from "../src";

describe("TokenChain", () => {
  it("prefers GITHUB_TOKEN over GH_TOKEN and both over the gh CLI", async () => {
    const ghCli = vi.fn(async () => "cli");
    const chain = new TokenChain({ env: { GITHUB_TOKEN: "a", GH_TOKEN: "b" }, ghCli });
    expect(await chain.getToken()).toEqual({ token: "a", source: "env:GITHUB_TOKEN" });
    expect(ghCli).not.toHaveBeenCalled();
  });

  it("falls through a failing secrets store and a failing gh CLI instead of throwing", async () => {
    const chain = new TokenChain({
      stored: async () => {
        throw new Error("keychain locked");
      },
      env: {},
      ghCli: async () => {
        throw new Error("gh exploded");
      },
    });
    await expect(chain.getToken()).resolves.toBeNull();
    const withEnv = new TokenChain({
      stored: async () => {
        throw new Error("keychain locked");
      },
      env: { GH_TOKEN: "g" },
    });
    expect(await withEnv.getToken()).toEqual({ token: "g", source: "env:GH_TOKEN" });
  });

  it("treats empty values as absent", async () => {
    const chain = new TokenChain({
      stored: async () => "",
      env: { GITHUB_TOKEN: "", GH_TOKEN: "" },
      ghCli: async () => "",
    });
    expect(await chain.getToken()).toBeNull();
  });

  it("caches the discovered token (including 'none') until reset", async () => {
    let stored: string | null = null;
    const ghCli = vi.fn(async () => null);
    const chain = new TokenChain({ stored: async () => stored, env: {}, ghCli });
    expect(await chain.getToken()).toBeNull();
    stored = "connected";
    expect(await chain.getToken()).toBeNull();
    expect(ghCli).toHaveBeenCalledTimes(1);
    chain.reset();
    expect(await chain.getToken()).toEqual({ token: "connected", source: "connected-account" });
  });

  it("does not read process.env when an env is injected", async () => {
    const before = process.env.GITHUB_TOKEN;
    process.env.GITHUB_TOKEN = "from-process";
    try {
      const chain = new TokenChain({ env: {}, ghCli: async () => null });
      expect(await chain.getToken()).toBeNull();
    } finally {
      if (before === undefined) delete process.env.GITHUB_TOKEN;
      else process.env.GITHUB_TOKEN = before;
    }
  });
});

describe("ghAuthToken (with a fake gh on PATH)", () => {
  let bin: string;
  let path: string | undefined;

  beforeEach(() => {
    bin = mkdtempSync(join(tmpdir(), "himyc-fake-gh-"));
    path = process.env.PATH;
    // only the fake gh and the shell it needs
    process.env.PATH = [bin, "/usr/bin", "/bin"].join(delimiter);
  });
  afterEach(() => {
    process.env.PATH = path;
    rmSync(bin, { recursive: true, force: true });
  });

  const fakeGh = (script: string) => {
    const file = join(bin, "gh");
    writeFileSync(file, `#!/bin/sh\n${script}\n`);
    chmodSync(file, 0o755);
  };

  it.skipIf(process.platform === "win32")(
    "returns the trimmed token and asks for github.com without prompting",
    async () => {
      fakeGh(
        'if [ "$1 $2 $3 $4" = "auth token --hostname github.com" ] && [ "$GH_PROMPT_DISABLED" = "1" ]; then echo "  gho_fake  "; else exit 3; fi',
      );
      expect(await ghAuthToken()).toBe("gho_fake");
    },
  );

  it.skipIf(process.platform === "win32")("returns null when gh is logged out", async () => {
    fakeGh('echo "not logged in" >&2; exit 1');
    expect(await ghAuthToken()).toBeNull();
  });

  it.skipIf(process.platform === "win32")("returns null when gh prints nothing", async () => {
    fakeGh("exit 0");
    expect(await ghAuthToken()).toBeNull();
  });

  it("returns null when gh is not installed", async () => {
    process.env.PATH = bin;
    expect(await ghAuthToken()).toBeNull();
  });
});

describe("gitAuthHeader", () => {
  it("builds a basic-auth header git accepts for GitHub tokens", () => {
    const header = gitAuthHeader("ghs_secret");
    expect(header).toMatch(/^Authorization: Basic /);
    const encoded = header.replace("Authorization: Basic ", "");
    expect(Buffer.from(encoded, "base64").toString()).toBe("x-access-token:ghs_secret");
  });

  it("is fully hidden by redaction", () => {
    const header = gitAuthHeader("ghs_secret");
    expect(redact(`fatal: header ${header}`)).toBe("fatal: header Authorization: Basic ***");
  });
});
