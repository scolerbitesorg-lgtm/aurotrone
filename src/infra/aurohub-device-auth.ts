import { isRecord } from "@aurotrone/normalization-core/record-coerce";
import { registerSecretValueForRedaction } from "../logging/secret-redaction-registry.js";
import {
  fetchAuroHubJson,
  parseAuroHubJsonBody,
  resolveAuroHubBaseUrl,
  withAuroHubResponse,
  type AuroHubFetchOptions,
} from "./aurohub-client.js";

const MAX_DEVICE_RESPONSE_BYTES = 8 * 1024;

export async function startAuroHubDeviceSignIn(options: AuroHubFetchOptions) {
  const baseUrl = resolveAuroHubBaseUrl(options.baseUrl);
  const result = await fetchAuroHubJson<unknown>({
    ...options,
    baseUrl,
    path: "/api/cli/device/code",
    method: "POST",
    skipAuth: true,
    json: { label: "Aurotrone Template publishing", site_url: baseUrl },
    maxResponseBytes: MAX_DEVICE_RESPONSE_BYTES,
  });
  if (!isRecord(result)) {
    throw new Error("AuroHub returned an invalid sign-in response.");
  }
  const verificationUrl =
    typeof result.verification_uri === "string" ? URL.parse(result.verification_uri) : null;
  const deviceCode = result.device_code;
  const userCode = result.user_code;
  const interval = result.interval;
  const expiresIn = result.expires_in;
  if (
    !verificationUrl ||
    verificationUrl.origin !== new URL(baseUrl).origin ||
    verificationUrl.pathname !== "/cli/device" ||
    verificationUrl.username ||
    verificationUrl.password ||
    typeof userCode !== "string" ||
    !/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/u.test(userCode) ||
    typeof deviceCode !== "string" ||
    !deviceCode ||
    typeof interval !== "number" ||
    !Number.isSafeInteger(interval) ||
    interval <= 0 ||
    interval > 60 ||
    typeof expiresIn !== "number" ||
    !Number.isSafeInteger(expiresIn) ||
    expiresIn > 15 * 60 ||
    expiresIn <= interval
  ) {
    throw new Error("AuroHub returned an invalid sign-in response.");
  }
  registerSecretValueForRedaction(deviceCode);
  return {
    deviceCode,
    verificationUrl: new URL(verificationUrl.pathname, verificationUrl.origin).href,
    userCode,
    intervalMs: interval * 1_000,
    expiresInMs: expiresIn * 1_000,
  };
}

type AuroHubDeviceSignInResult =
  | { kind: "pending" }
  | { kind: "denied" }
  | { kind: "expired" }
  | { kind: "authorized"; token: string };

export async function pollAuroHubDeviceSignIn(
  deviceCode: string,
  options: AuroHubFetchOptions,
): Promise<AuroHubDeviceSignInResult> {
  return await withAuroHubResponse(
    {
      ...options,
      path: "/api/cli/device/token",
      method: "POST",
      skipAuth: true,
      json: {
        device_code: deviceCode,
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      },
    },
    async ({ response, url }) => {
      const result = await parseAuroHubJsonBody<unknown>(
        response,
        url,
        options.timeoutMs,
        MAX_DEVICE_RESPONSE_BYTES,
      ).catch(() => null);
      if (isRecord(result)) {
        if (
          response.ok &&
          result.token_type === "bearer" &&
          typeof result.access_token === "string" &&
          result.access_token
        ) {
          registerSecretValueForRedaction(result.access_token);
          return { kind: "authorized", token: result.access_token };
        }
        if (response.status === 428 && result.error === "authorization_pending") {
          return { kind: "pending" };
        }
        if (response.status === 400 && result.error === "access_denied") {
          return { kind: "denied" };
        }
        if (response.status === 400 && result.error === "expired_token") {
          return { kind: "expired" };
        }
      }
      throw new Error("AuroHub could not confirm sign-in. Try signing in again.");
    },
  );
}
