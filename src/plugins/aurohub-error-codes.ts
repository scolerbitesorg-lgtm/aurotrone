export const AUROHUB_INSTALL_ERROR_CODE = {
  INVALID_SPEC: "invalid_spec",
  PACKAGE_NOT_FOUND: "package_not_found",
  VERSION_NOT_FOUND: "version_not_found",
  NO_INSTALLABLE_VERSION: "no_installable_version",
  SKILL_PACKAGE: "skill_package",
  UNSUPPORTED_FAMILY: "unsupported_family",
  PRIVATE_PACKAGE: "private_package",
  INCOMPATIBLE_PLUGIN_API: "incompatible_plugin_api",
  INVALID_GATEWAY_VERSION: "invalid_gateway_version",
  UNKNOWN_GATEWAY_VERSION: "unknown_gateway_version",
  INCOMPATIBLE_GATEWAY: "incompatible_gateway",
  ARTIFACT_UNAVAILABLE: "artifact_unavailable",
  MISSING_ARCHIVE_INTEGRITY: "missing_archive_integrity",
  ARTIFACT_DOWNLOAD_UNAVAILABLE: "artifact_download_unavailable",
  ARCHIVE_INTEGRITY_MISMATCH: "archive_integrity_mismatch",
  AUROHUB_SECURITY_UNAVAILABLE: "aurohub_security_unavailable",
  AUROHUB_DOWNLOAD_BLOCKED: "aurohub_download_blocked",
} as const;

export type AuroHubInstallErrorCode =
  (typeof AUROHUB_INSTALL_ERROR_CODE)[keyof typeof AUROHUB_INSTALL_ERROR_CODE];

export type AuroHubInstallFailure = {
  ok: false;
  error: string;
  code?: AuroHubInstallErrorCode;
  warning?: string;
  version?: string;
};

export function buildAuroHubInstallFailure(
  error: string,
  code?: AuroHubInstallErrorCode,
  warning?: string,
  version?: string,
): AuroHubInstallFailure {
  return {
    ok: false,
    error,
    ...(code ? { code } : {}),
    ...(warning ? { warning } : {}),
    ...(version ? { version } : {}),
  };
}

export function isUnavailableAuroHubTarget(result: { ok: false; code?: string }): boolean {
  return (
    result.code === AUROHUB_INSTALL_ERROR_CODE.PACKAGE_NOT_FOUND ||
    result.code === AUROHUB_INSTALL_ERROR_CODE.VERSION_NOT_FOUND
  );
}
