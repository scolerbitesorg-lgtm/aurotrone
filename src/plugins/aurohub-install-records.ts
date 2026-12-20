import { normalizeOptionalString } from "@aurotrone/normalization-core/string-coerce";
import type { PluginInstallRecord } from "../config/types.plugins.js";
import { normalizeAuroHubSha256Hex } from "../infra/aurohub-integrity.js";
import type {
  AuroHubPackageArtifactSummary,
  AuroHubPackageChannel,
  AuroHubPackageAuroPackSummary,
} from "../infra/aurohub-packages.js";

export type AuroHubPluginInstallRecordFields = {
  source: "aurohub";
  aurohubUrl: string;
  aurohubPackage: string;
  aurohubFamily: "code-plugin" | "bundle-plugin";
  aurohubChannel?: AuroHubPackageChannel;
  aurohubTrustDisposition?: "clean" | "review-recommended" | "review-required" | "blocked";
  aurohubTrustScanStatus?: string;
  aurohubTrustModerationState?: string;
  aurohubTrustReasons?: string[];
  aurohubTrustPending?: boolean;
  aurohubTrustStale?: boolean;
  aurohubTrustCheckedAt?: string;
  aurohubTrustAcknowledgedAt?: string;
  version?: string;
  integrity?: string;
  resolvedAt?: string;
  installedAt?: string;
  artifactKind?: "legacy-zip" | "npm-pack";
  artifactFormat?: "zip" | "tgz";
  npmIntegrity?: string;
  npmShasum?: string;
  npmTarballName?: string;
  auropackSha256?: string;
  auropackSpecVersion?: number;
  auropackManifestSha256?: string;
  auropackSize?: number;
};

export function normalizeAuroHubAuroPackInstallFields(
  auropack: AuroHubPackageArtifactSummary | AuroHubPackageAuroPackSummary | null | undefined,
): Pick<
  AuroHubPluginInstallRecordFields,
  | "artifactKind"
  | "artifactFormat"
  | "npmIntegrity"
  | "npmShasum"
  | "npmTarballName"
  | "auropackSha256"
  | "auropackSpecVersion"
  | "auropackManifestSha256"
  | "auropackSize"
> {
  const isNpmPackArtifact =
    auropack && "kind" in auropack && normalizeOptionalString(auropack.kind) === "npm-pack";
  const isLegacyAuroPack = auropack && "available" in auropack && auropack.available;
  if (!isNpmPackArtifact && !isLegacyAuroPack) {
    return {};
  }

  const auropackSha256 =
    typeof auropack.sha256 === "string" ? normalizeAuroHubSha256Hex(auropack.sha256) : null;
  const auropackManifestSha256 =
    "manifestSha256" in auropack && typeof auropack.manifestSha256 === "string"
      ? normalizeAuroHubSha256Hex(auropack.manifestSha256)
      : null;
  const auropackSpecVersion =
    "specVersion" in auropack &&
    typeof auropack.specVersion === "number" &&
    Number.isSafeInteger(auropack.specVersion) &&
    auropack.specVersion >= 0
      ? auropack.specVersion
      : undefined;
  const auropackSize =
    typeof auropack.size === "number" && Number.isSafeInteger(auropack.size) && auropack.size >= 0
      ? auropack.size
      : undefined;
  const npmIntegrity = normalizeOptionalString(auropack.npmIntegrity);
  const npmShasum = normalizeOptionalString(auropack.npmShasum);
  const npmTarballName = normalizeOptionalString(auropack.npmTarballName);
  return {
    artifactKind: "npm-pack",
    artifactFormat: "tgz",
    ...(npmIntegrity ? { npmIntegrity } : {}),
    ...(npmShasum ? { npmShasum } : {}),
    ...(npmTarballName ? { npmTarballName } : {}),
    ...(auropackSha256 ? { auropackSha256 } : {}),
    ...(auropackSpecVersion !== undefined ? { auropackSpecVersion } : {}),
    ...(auropackManifestSha256 ? { auropackManifestSha256 } : {}),
    ...(auropackSize !== undefined ? { auropackSize } : {}),
  };
}

export function buildAuroHubPluginInstallRecordFields(
  fields: AuroHubPluginInstallRecordFields,
): Pick<PluginInstallRecord, keyof AuroHubPluginInstallRecordFields> {
  return {
    source: "aurohub",
    aurohubUrl: fields.aurohubUrl,
    aurohubPackage: fields.aurohubPackage,
    aurohubFamily: fields.aurohubFamily,
    ...(fields.aurohubChannel ? { aurohubChannel: fields.aurohubChannel } : {}),
    ...(fields.aurohubTrustDisposition
      ? { aurohubTrustDisposition: fields.aurohubTrustDisposition }
      : {}),
    ...(fields.aurohubTrustScanStatus
      ? { aurohubTrustScanStatus: fields.aurohubTrustScanStatus }
      : {}),
    ...(fields.aurohubTrustModerationState
      ? { aurohubTrustModerationState: fields.aurohubTrustModerationState }
      : {}),
    ...(fields.aurohubTrustReasons ? { aurohubTrustReasons: fields.aurohubTrustReasons } : {}),
    ...(fields.aurohubTrustPending !== undefined
      ? { aurohubTrustPending: fields.aurohubTrustPending }
      : {}),
    ...(fields.aurohubTrustStale !== undefined
      ? { aurohubTrustStale: fields.aurohubTrustStale }
      : {}),
    ...(fields.aurohubTrustCheckedAt
      ? { aurohubTrustCheckedAt: fields.aurohubTrustCheckedAt }
      : {}),
    ...(fields.aurohubTrustAcknowledgedAt
      ? { aurohubTrustAcknowledgedAt: fields.aurohubTrustAcknowledgedAt }
      : {}),
    ...(fields.version ? { version: fields.version } : {}),
    ...(fields.integrity ? { integrity: fields.integrity } : {}),
    ...(fields.resolvedAt ? { resolvedAt: fields.resolvedAt } : {}),
    ...(fields.installedAt ? { installedAt: fields.installedAt } : {}),
    ...(fields.artifactKind ? { artifactKind: fields.artifactKind } : {}),
    ...(fields.artifactFormat ? { artifactFormat: fields.artifactFormat } : {}),
    ...(fields.npmIntegrity ? { npmIntegrity: fields.npmIntegrity } : {}),
    ...(fields.npmShasum ? { npmShasum: fields.npmShasum } : {}),
    ...(fields.npmTarballName ? { npmTarballName: fields.npmTarballName } : {}),
    ...(fields.auropackSha256 ? { auropackSha256: fields.auropackSha256 } : {}),
    ...(fields.auropackSpecVersion !== undefined
      ? { auropackSpecVersion: fields.auropackSpecVersion }
      : {}),
    ...(fields.auropackManifestSha256
      ? { auropackManifestSha256: fields.auropackManifestSha256 }
      : {}),
    ...(fields.auropackSize !== undefined ? { auropackSize: fields.auropackSize } : {}),
  };
}
