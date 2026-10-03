import { EngineError } from "@himyc/schema";
import type { FetchLike } from "./api";

/**
 * GitHub OAuth device flow (Q5, D4.7). Works for GitHub Apps and OAuth Apps
 * and needs no client secret. Configure the GitHub App with "Expire user
 * authorization tokens" OFF: refreshing expiring tokens requires the client
 * secret, which a local tool cannot keep secret.
 */
export interface DeviceCode {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  interval: number;
}

export interface DeviceToken {
  accessToken: string;
  tokenType: string;
  scope: string;
  refreshToken?: string;
  expiresIn?: number;
}

const GH = "https://github.com";

async function post(fetch: FetchLike, path: string, body: Record<string, string>, base = GH) {
  const res = await fetch(`${base}${path}`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "User-Agent": "how-i-met-your-change",
    },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok && !json.error)
    throw new EngineError("GITHUB_ERROR", `GitHub device flow failed (${res.status})`);
  return json;
}

export async function startDeviceFlow(
  clientId: string,
  opts: { fetch?: FetchLike; baseUrl?: string } = {},
): Promise<DeviceCode> {
  const fetch = opts.fetch ?? ((u, i) => globalThis.fetch(u, i));
  const j = await post(fetch, "/login/device/code", { client_id: clientId }, opts.baseUrl);
  if (j.error)
    throw new EngineError(
      "GITHUB_ERROR",
      `GitHub refused the device flow: ${j.error_description ?? j.error}`,
      {
        hint: "Check the GitHub App client ID and that device flow is enabled for the app.",
      },
    );
  return {
    deviceCode: String(j.device_code),
    userCode: String(j.user_code),
    verificationUri: String(j.verification_uri),
    expiresIn: Number(j.expires_in),
    interval: Number(j.interval ?? 5),
  };
}

/** Poll until the user approves, denies, or the code expires. */
export async function pollDeviceFlow(
  clientId: string,
  code: DeviceCode,
  opts: {
    fetch?: FetchLike;
    baseUrl?: string;
    signal?: AbortSignal;
    sleep?: (ms: number) => Promise<void>;
  } = {},
): Promise<DeviceToken> {
  const fetch = opts.fetch ?? ((u, i) => globalThis.fetch(u, i));
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  let interval = code.interval;
  const deadline = Date.now() + code.expiresIn * 1000;
  while (Date.now() < deadline) {
    if (opts.signal?.aborted) throw new EngineError("CANCELLED", "Cancelled");
    await sleep(interval * 1000);
    const j = await post(
      fetch,
      "/login/oauth/access_token",
      {
        client_id: clientId,
        device_code: code.deviceCode,
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      },
      opts.baseUrl,
    );
    if (j.access_token) {
      const t: DeviceToken = {
        accessToken: String(j.access_token),
        tokenType: String(j.token_type ?? "bearer"),
        scope: String(j.scope ?? ""),
      };
      if (j.refresh_token) t.refreshToken = String(j.refresh_token);
      if (j.expires_in) t.expiresIn = Number(j.expires_in);
      return t;
    }
    switch (j.error) {
      case "authorization_pending":
        continue;
      case "slow_down":
        interval = Number(j.interval ?? interval + 5);
        continue;
      case "expired_token":
        break;
      case "access_denied":
        throw new EngineError("SOURCE_AUTH_REQUIRED", "GitHub access was denied", {
          hint: "Start “Connect GitHub” again and approve the request.",
        });
      default:
        throw new EngineError(
          "GITHUB_ERROR",
          `GitHub device flow error: ${j.error_description ?? j.error}`,
        );
    }
    break;
  }
  throw new EngineError("SOURCE_AUTH_REQUIRED", "The GitHub code expired before it was approved", {
    hint: "Start “Connect GitHub” again.",
  });
}
