import { normalizeOptionalString } from "@aurotrone/normalization-core/string-coerce";
import {
  createAuroHubError,
  isAuroHubTelemetryDisabled,
  resolveAuroHubAuthToken,
  resolveAuroHubBaseUrl,
  withAuroHubResponse,
  type AuroHubFetchOptions,
} from "./aurohub-client.js";

export async function reportAuroHubInstallTelemetry(
  params: AuroHubFetchOptions,
  buildEvent: () => Record<string, unknown> | undefined,
): Promise<void> {
  const baseUrl = resolveAuroHubBaseUrl(params.baseUrl);
  const token = normalizeOptionalString(params.token) ?? (await resolveAuroHubAuthToken(baseUrl));
  if (!token || isAuroHubTelemetryDisabled()) {
    return;
  }
  const json = buildEvent();
  if (!json) {
    return;
  }
  await withAuroHubResponse(
    {
      ...params,
      baseUrl,
      path: "/api/cli/telemetry/install",
      method: "POST",
      token,
      json,
    },
    async ({ response, url, hasToken }) => {
      if (!response.ok) {
        throw await createAuroHubError(response, url, hasToken, params.timeoutMs);
      }
    },
  );
}
