import type {
  AuroHubDownloadability,
  AuroHubSelectedRelease,
} from "../../packages/gateway-protocol/src/schema/aurohub-listing.js";
import type { PluginInstallTrust } from "../../packages/gateway-protocol/src/schema/plugins.js";
import {
  readAuroHubStringField,
  readAuroHubStringArrayField,
  readRequiredAuroHubStringField,
  readRequiredAuroHubNumberField,
} from "./aurohub-client.js";
import { parseAuroHubPackageSecurityResponse } from "./aurohub-packages.js";
export type AuroHubPluginSecurity = {
  status: string;
  auditUrl?: string;
  verdict?: string;
  summary?: string;
  guidance?: string;
  checkedAt?: number;
};

export async function readAuroHubPluginReleaseFacts(params: {
  value: Record<string, unknown>;
  versionRecord: Record<string, unknown> | undefined;
  packageName: string;
  version?: string;
}) {
  const { value, versionRecord } = params;
  const selectedRelease: AuroHubSelectedRelease | null = versionRecord
    ? {
        version: readRequiredAuroHubStringField(
          versionRecord,
          "version",
          "selected plugin release",
        ),
        ...(versionRecord.createdAt != null
          ? {
              createdAt: readRequiredAuroHubNumberField(
                versionRecord,
                "createdAt",
                "selected plugin release",
              ),
            }
          : {}),
        ...(versionRecord.changelog != null
          ? {
              changelog:
                readAuroHubStringField(versionRecord, "changelog", "selected plugin release") ??
                undefined,
            }
          : {}),
        tags:
          readAuroHubStringArrayField(versionRecord, "distTags", "selected plugin release") ?? [],
      }
    : null;
  if (params.version && selectedRelease?.version !== params.version) {
    throw new Error("AuroHub did not return the requested plugin release.");
  }
  const readme = readAuroHubStringField(value, "readme", "plugin detail response");
  if (readme && Buffer.byteLength(readme, "utf8") > 512 * 1024) {
    throw new Error("AuroHub plugin README exceeded 524288 bytes.");
  }
  let security: AuroHubPluginSecurity | undefined;
  let trust: PluginInstallTrust | undefined;
  let downloadability: AuroHubDownloadability = selectedRelease
    ? {
        status: "unknown",
        reason: "AuroHub does not expose artifact storage availability for this release.",
      }
    : { status: "unavailable", reason: "The listing has no selected release." };
  if (value.security != null) {
    try {
      const parsedSecurity = parseAuroHubPackageSecurityResponse(value.security);
      if (
        !selectedRelease ||
        (parsedSecurity.package?.name && parsedSecurity.package.name !== params.packageName) ||
        (parsedSecurity.release?.version &&
          parsedSecurity.release.version !== selectedRelease.version)
      ) {
        throw new Error("AuroHub security metadata does not describe the selected release.");
      }
      const { assessAuroHubTrust } = await import("./aurohub-install-trust.js");
      const disposition = assessAuroHubTrust(parsedSecurity);
      const securityTrust = parsedSecurity.trust;
      const moderationStatus =
        securityTrust.moderationState && securityTrust.moderationState !== "approved"
          ? securityTrust.moderationState
          : undefined;
      const trustStatus = securityTrust.pending
        ? "pending"
        : securityTrust.stale
          ? "stale"
          : (moderationStatus ?? securityTrust.scanStatus ?? "unknown");
      const normalizedTrustStatus = trustStatus.trim().toLowerCase();
      const status =
        disposition === "blocked"
          ? "blocked"
          : disposition !== "clean" &&
              (normalizedTrustStatus === "clean" || normalizedTrustStatus === "benign")
            ? "review"
            : trustStatus;
      security = {
        status,
        ...(parsedSecurity.verdict ? { verdict: parsedSecurity.verdict } : {}),
        auditUrl: parsedSecurity.securityAuditUrl,
        summary: parsedSecurity.overview,
      };
      trust = {
        disposition,
        reasons: parsedSecurity.trust.reasons,
        pending: parsedSecurity.trust.pending,
        stale: parsedSecurity.trust.stale,
      };
      if (parsedSecurity.trust.blockedFromDownload) {
        downloadability = {
          status: "unavailable",
          reason:
            parsedSecurity.trust.reasons.join("; ") || "AuroHub blocks downloads of this release.",
        };
      }
    } catch {}
  }

  return { selectedRelease, readme, security, trust, downloadability };
}
