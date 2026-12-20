import { isDefaultAuroHubBaseUrl } from "../infra/aurohub-client.js";
import type { AuroHubPackageDetail } from "../infra/aurohub-packages.js";

type AuroHubPackage = NonNullable<AuroHubPackageDetail["package"]>;

export function isDefaultOfficialAuroHubPackage(params: {
  baseUrl?: string;
  pkg: AuroHubPackage;
}): boolean {
  return (
    isDefaultAuroHubBaseUrl(params.baseUrl) &&
    (params.pkg.channel === "official" || params.pkg.isOfficial)
  );
}
