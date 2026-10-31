import { describe, expect, it } from "vitest";
import { type DeviceCode, type FetchLike, pollDeviceFlow, startDeviceFlow } from "../src";

const code = (over: Partial<DeviceCode> = {}): DeviceCode => ({
  deviceCode: "dc",
  userCode: "ABCD-1234",
  verificationUri: "https://github.com/login/device",
  expiresIn: 900,
  interval: 1,
  ...over,
});

function scripted(replies: (Response | (() => Response))[]) {
  const calls: { url: string; body: Record<string, string> }[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, body: JSON.parse(String(init?.body)) });
    const next = replies.shift();
    if (!next) throw new Error("no more replies");
    return typeof next === "function" ? next() : next;
  };
  return { calls, fetch };
}

const noSleep = async () => {};

describe("startDeviceFlow", () => {
  it("posts the client id to the configured base URL and defaults the interval", async () => {
    const { calls, fetch } = scripted([
      Response.json({
        device_code: "dc",
        user_code: "UC",
        verification_uri: "https://ghe.example/login/device",
        expires_in: 600,
      }),
    ]);
    const c = await startDeviceFlow("Iv1.client", { fetch, baseUrl: "https://ghe.example" });
    expect(calls[0]).toEqual({
      url: "https://ghe.example/login/device/code",
      body: { client_id: "Iv1.client" },
    });
    expect(c).toEqual({
      deviceCode: "dc",
      userCode: "UC",
      verificationUri: "https://ghe.example/login/device",
      expiresIn: 600,
      interval: 5,
    });
  });

  it("reports GitHub's refusal with its description", async () => {
    const { fetch } = scripted([
      Response.json(
        { error: "device_flow_disabled", error_description: "Device Flow must be enabled" },
        { status: 400 },
      ),
    ]);
    await expect(startDeviceFlow("c", { fetch })).rejects.toMatchObject({
      code: "GITHUB_ERROR",
      message: expect.stringContaining("Device Flow must be enabled"),
      hint: expect.stringContaining("client ID"),
    });
  });

  it("reports an HTTP failure without a JSON body by status", async () => {
    const { fetch } = scripted([new Response("<html>bad gateway</html>", { status: 502 })]);
    await expect(startDeviceFlow("c", { fetch })).rejects.toMatchObject({
      code: "GITHUB_ERROR",
      message: "GitHub device flow failed (502)",
    });
  });
});

describe("pollDeviceFlow", () => {
  it("sends the device-code grant and maps the full token", async () => {
    const { calls, fetch } = scripted([
      Response.json({
        access_token: "ghu_a",
        refresh_token: "ghr_b",
        expires_in: 28800,
        scope: "repo",
      }),
    ]);
    const t = await pollDeviceFlow("cid", code(), { fetch, sleep: noSleep });
    expect(calls[0]).toEqual({
      url: "https://github.com/login/oauth/access_token",
      body: {
        client_id: "cid",
        device_code: "dc",
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      },
    });
    expect(t).toEqual({
      accessToken: "ghu_a",
      tokenType: "bearer",
      scope: "repo",
      refreshToken: "ghr_b",
      expiresIn: 28800,
    });
  });

  it("keeps polling when 'pending' comes back with a non-2xx status", async () => {
    const { fetch } = scripted([
      Response.json({ error: "authorization_pending" }, { status: 400 }),
      Response.json({ access_token: "ghu_a" }),
    ]);
    const t = await pollDeviceFlow("c", code(), { fetch, sleep: noSleep });
    expect(t).toEqual({ accessToken: "ghu_a", tokenType: "bearer", scope: "" });
  });

  it("adds five seconds on slow_down when GitHub gives no new interval", async () => {
    const waits: number[] = [];
    const { fetch } = scripted([
      Response.json({ error: "slow_down" }),
      Response.json({ error: "slow_down" }),
      Response.json({ access_token: "ghu_a" }),
    ]);
    await pollDeviceFlow("c", code({ interval: 2 }), {
      fetch,
      sleep: async (ms) => void waits.push(ms),
    });
    expect(waits).toEqual([2000, 7000, 12000]);
  });

  it("stops on expired_token without polling again", async () => {
    const { calls, fetch } = scripted([
      Response.json({ error: "expired_token" }),
      Response.json({ access_token: "never" }),
    ]);
    await expect(pollDeviceFlow("c", code(), { fetch, sleep: noSleep })).rejects.toMatchObject({
      code: "SOURCE_AUTH_REQUIRED",
      message: expect.stringContaining("expired"),
    });
    expect(calls).toHaveLength(1);
  });

  it("gives up once the code's lifetime has passed", async () => {
    const { calls, fetch } = scripted([]);
    await expect(
      pollDeviceFlow("c", code({ expiresIn: 0 }), { fetch, sleep: noSleep }),
    ).rejects.toMatchObject({
      code: "SOURCE_AUTH_REQUIRED",
      message: expect.stringContaining("expired"),
    });
    expect(calls).toHaveLength(0);
  });

  it("reports unknown errors with GitHub's description", async () => {
    const { fetch } = scripted([
      Response.json({ error: "incorrect_client_credentials", error_description: "bad client" }),
    ]);
    await expect(pollDeviceFlow("c", code(), { fetch, sleep: noSleep })).rejects.toMatchObject({
      code: "GITHUB_ERROR",
      message: "GitHub device flow error: bad client",
    });
  });

  it("fails on a server error with no JSON", async () => {
    const { fetch } = scripted([new Response("oops", { status: 500 })]);
    await expect(pollDeviceFlow("c", code(), { fetch, sleep: noSleep })).rejects.toMatchObject({
      code: "GITHUB_ERROR",
      message: "GitHub device flow failed (500)",
    });
  });

  it("stops when cancelled between polls", async () => {
    const ctl = new AbortController();
    const { calls, fetch } = scripted([
      () => {
        ctl.abort();
        return Response.json({ error: "authorization_pending" });
      },
    ]);
    await expect(
      pollDeviceFlow("c", code(), { fetch, sleep: noSleep, signal: ctl.signal }),
    ).rejects.toMatchObject({ code: "CANCELLED" });
    expect(calls).toHaveLength(1);
  });
});
