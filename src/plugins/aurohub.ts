import {
  normalizeLowercaseStringOrEmpty,
  normalizeOptionalString,
} from "@aurotrone/normalization-core/string-coerce";
import { sanitizeTerminalText } from "../../packages/terminal-core/src/safe-text.js";
import type { PluginInstallRecord } from "../config/types.plugins.js";
import {
  DEFAULT_MAX_ARCHIVE_BYTES_ZIP,
  DEFAULT_MAX_ENTRIES,
  DEFAULT_MAX_EXTRACTED_BYTES,
  DEFAULT_MAX_ENTRY_BYTES,
  type ArchiveEntryKind,
} from "../infra/archive.js";
import { downloadAuroHubPackageArchive } from "../infra/aurohub-artifacts.js";
import {
  AuroHubRequestError,
  isDefaultAuroHubBaseUrl,
  resolveAuroHubBaseUrl,
} from "../infra/aurohub-client.js";
import { checkAuroHubPackageTrust } from "../infra/aurohub-install-trust.js";
import {
  normalizeAuroHubSha256Integrity,
  normalizeAuroHubSha256Hex,
} from "../infra/aurohub-integrity.js";
import {
  fetchAuroHubPackageArtifact,
  fetchAuroHubPackageDetail,
  fetchAuroHubPackageVersion,
  resolveLatestVersionFromPackage,
  type AuroHubPackageArtifactSummary,
  type AuroHubPackageArtifactResolverResponse,
  type AuroHubPackageCompatibility,
  type AuroHubPackageDetail,
  type AuroHubPackageAuroPackSummary,
  type AuroHubResolvedArtifact,
} from "../infra/aurohub-packages.js";
import { parseAuroHubPluginSpec } from "../infra/aurohub-spec.js";
import { formatErrorMessage } from "../infra/errors.js";
import type { ExtractedArchiveVerification } from "../infra/install-flow.js";
import type { TimedInstallModeOptions } from "../infra/install-mode-options.js";
import { withInstallActivity } from "../infra/install-progress.js";
import { resolveCompatibilityHostVersion } from "../version.js";
import type { RuntimeVersionEnv } from "../version.js";
import {
  AUROHUB_GENERATED_ARCHIVE_METADATA_FILE,
  mapAuroHubArchiveReadFailure,
  verifyAuroHubExtractedFiles,
  type AuroHubFileVerificationEntry,
} from "./aurohub-archive-verification.js";
import {
  buildAuroHubInstallFailure,
  AUROHUB_INSTALL_ERROR_CODE,
  type AuroHubInstallFailure,
} from "./aurohub-error-codes.js";
import {
  normalizeAuroHubAuroPackInstallFields,
  type AuroHubPluginInstallRecordFields,
} from "./aurohub-install-records.js";
import { isDefaultOfficialAuroHubPackage } from "./aurohub-official-source.js";
import {
  formatAuroHubReleaseLabel,
  formatAuroHubSpecifier,
  logAuroHubPackageSummary,
  type PluginInstallLogger,
} from "./aurohub-presentation.js";
import { prepareAuroHubInstalledRetention } from "./aurohub-retained-install.js";
import type { InstallSafetyOverrides } from "./install-security-scan.js";
import { copyPluginInstallTransactionRequest } from "./install-transaction.js";
import type { PluginInstallArtifactCallbacks } from "./install-types.js";
import {
  installPluginFromArchive,
  PLUGIN_INSTALL_ERROR_CODE,
  type InstallPluginResult,
} from "./install.js";
import { checkMinHostVersion } from "./min-host-version.js";
import { satisfiesPluginApiRange } from "./package-compat.js";

export { AUROHUB_INSTALL_ERROR_CODE };

type AuroHubFileEntryLike = {
  path?: unknown;
  sha256?: unknown;
};

type AuroHubArchiveVerification =
  | {
      kind: "archive-integrity";
      integrity: string;
    }
  | {
      kind: "file-list";
      files: AuroHubFileVerificationEntry[];
    };

type AuroHubArchiveVerificationResolution =
  | {
      ok: true;
      verification: AuroHubArchiveVerification | null;
    }
  | AuroHubInstallFailure;

type AuroHubArtifactResolverVersion = NonNullable<
  Exclude<AuroHubPackageArtifactResolverResponse["version"], string | null | undefined>
>;

type AuroHubInstallArtifactDecision = {
  version: string;
  compatibility?: AuroHubPackageCompatibility | null;
  verification: AuroHubArchiveVerification | null;
  auropack?: AuroHubPackageArtifactSummary | AuroHubPackageAuroPackSummary | null;
};

const AUROHUB_ARCHIVE_LIMITS = {
  maxArchiveBytes: DEFAULT_MAX_ARCHIVE_BYTES_ZIP,
  maxEntries: DEFAULT_MAX_ENTRIES,
  maxExtractedBytes: DEFAULT_MAX_EXTRACTED_BYTES,
  maxEntryBytes: DEFAULT_MAX_ENTRY_BYTES,
};

function resolveAuroHubNpmPackArtifact(
  version: Pick<AuroHubArtifactResolverVersion, "artifact" | "auropack">,
): AuroHubPackageArtifactSummary | AuroHubPackageAuroPackSummary | null {
  if (version.artifact?.kind === "npm-pack") {
    return version.artifact;
  }
  if (version.auropack?.available === true) {
    return version.auropack;
  }
  return null;
}

type AuroHubResolvedArtifactWire = {
  artifactKind?: string | null;
  kind?: string | null;
  artifactSha256?: string | null;
  sha256?: string | null;
  npmIntegrity?: string | null;
  npmShasum?: string | null;
  size?: number | null;
  downloadUrl?: string | null;
};

function resolveTopLevelNpmPackArtifact(
  artifact: AuroHubResolvedArtifact | null | undefined,
): AuroHubPackageArtifactSummary | null {
  const wire = artifact as AuroHubResolvedArtifactWire | null | undefined;
  const artifactKind = wire?.artifactKind ?? wire?.kind;
  if (artifactKind !== "npm-pack") {
    return null;
  }
  if (typeof wire?.npmIntegrity !== "string") {
    return null;
  }
  return {
    kind: "npm-pack",
    format: "tgz",
    sha256: wire.artifactSha256 ?? wire.sha256 ?? null,
    npmIntegrity: wire.npmIntegrity,
    npmShasum: wire.npmShasum ?? null,
    size: wire.size ?? null,
    downloadUrl: wire.downloadUrl ?? null,
  };
}

function resolveTopLevelLegacyArchiveVerification(
  artifact: AuroHubResolvedArtifact | null | undefined,
): AuroHubArchiveVerification | null {
  const wire = artifact as AuroHubResolvedArtifactWire | null | undefined;
  const artifactKind = wire?.artifactKind ?? wire?.kind;
  const artifactSha256 = wire?.artifactSha256 ?? wire?.sha256;
  if (artifactKind !== "legacy-zip" || typeof artifactSha256 !== "string") {
    return null;
  }
  const integrity = normalizeAuroHubSha256Integrity(artifactSha256);
  return integrity ? { kind: "archive-integrity", integrity } : null;
}

function mapAuroHubRequestError(
  error: unknown,
  context: { stage: "package" | "version"; name: string; version?: string },
): AuroHubInstallFailure {
  if (error instanceof AuroHubRequestError && error.status === 404) {
    if (context.stage === "package") {
      return buildAuroHubInstallFailure(
        "Package not found on AuroHub.",
        AUROHUB_INSTALL_ERROR_CODE.PACKAGE_NOT_FOUND,
      );
    }
    return buildAuroHubInstallFailure(
      `Version not found on AuroHub: ${context.name}@${context.version ?? "unknown"}.`,
      AUROHUB_INSTALL_ERROR_CODE.VERSION_NOT_FOUND,
    );
  }
  return buildAuroHubInstallFailure(formatErrorMessage(error));
}

function isAuroHubArtifactDownloadPolicyBlock(error: unknown): boolean {
  if (!(error instanceof AuroHubRequestError)) {
    return false;
  }
  const body = normalizeLowercaseStringOrEmpty(error.responseBody);
  return (
    body.includes("blocked from download") ||
    body.includes("download disabled") ||
    body.includes("disabled download") ||
    body.includes("cannot be downloaded") ||
    body.includes("malicious") ||
    body.includes("quarantine") ||
    body.includes("revoked")
  );
}

function validateAuroHubRelativePath(value: unknown): { path: string } | { error: string } {
  if (typeof value !== "string") {
    return { error: `non-string value of type ${typeof value}` };
  }
  if (value.length === 0) {
    return { error: "empty string" };
  }
  if (value.trim() !== value) {
    return { error: `path "${value}" has leading or trailing whitespace` };
  }
  if (value.includes("\\")) {
    return { error: `path "${value}" contains backslashes` };
  }
  if (value.startsWith("/")) {
    return { error: `path "${value}" is absolute` };
  }
  const segments = value.split("/");
  if (segments.some((segment) => segment.length === 0)) {
    return { error: `path "${value}" contains an empty segment` };
  }
  if (segments.some((segment) => segment === "." || segment === "..")) {
    return { error: `path "${value}" contains dot segments` };
  }
  return { path: value };
}

function describeInvalidAuroHubSha256(value: unknown): string {
  if (typeof value !== "string") {
    return `non-string value of type ${typeof value}`;
  }
  if (value.length === 0) {
    return "empty string";
  }
  if (value.trim().length === 0) {
    return "whitespace-only string";
  }
  return `value "${value}" is not a 64-character hexadecimal SHA-256 digest`;
}

function resolveAuroHubArchiveVerification(
  metadata: Pick<AuroHubArtifactResolverVersion, "sha256hash" | "files">,
  packageName: string,
  version: string,
): AuroHubArchiveVerificationResolution {
  const sha256hashValue = metadata.sha256hash;
  const sha256hash = normalizeOptionalString(sha256hashValue);
  const integrity = sha256hash ? normalizeAuroHubSha256Integrity(sha256hash) : null;
  if (integrity) {
    return {
      ok: true,
      verification: {
        kind: "archive-integrity",
        integrity,
      },
    };
  }
  if (sha256hashValue !== undefined && sha256hashValue !== null) {
    const detail =
      typeof sha256hashValue === "string" && sha256hashValue.trim().length === 0
        ? "empty string"
        : typeof sha256hashValue === "string"
          ? `unrecognized value "${sha256hashValue.trim()}"`
          : `non-string value of type ${typeof sha256hashValue}`;
    return buildAuroHubInstallFailure(
      `AuroHub version metadata for "${packageName}@${version}" has an invalid sha256hash (${detail}).`,
      AUROHUB_INSTALL_ERROR_CODE.MISSING_ARCHIVE_INTEGRITY,
    );
  }
  const files = metadata.files;
  if (!Array.isArray(files) || files.length === 0) {
    return {
      ok: true,
      verification: null,
    };
  }
  const normalizedFiles: AuroHubFileVerificationEntry[] = [];
  const seenPaths = new Set<string>();
  for (const [index, file] of files.entries()) {
    if (!file || typeof file !== "object") {
      return buildAuroHubInstallFailure(
        `AuroHub version metadata for "${packageName}@${version}" has an invalid files[${index}] entry (expected an object, got ${file === null ? "null" : typeof file}).`,
        AUROHUB_INSTALL_ERROR_CODE.MISSING_ARCHIVE_INTEGRITY,
      );
    }
    const fileRecord = file as AuroHubFileEntryLike;
    const validatedPath = validateAuroHubRelativePath(fileRecord.path);
    const sha256Value = normalizeOptionalString(fileRecord.sha256);
    const sha256 = sha256Value ? normalizeAuroHubSha256Hex(sha256Value) : null;
    if ("error" in validatedPath) {
      return buildAuroHubInstallFailure(
        `AuroHub version metadata for "${packageName}@${version}" has an invalid files[${index}].path (${validatedPath.error}).`,
        AUROHUB_INSTALL_ERROR_CODE.MISSING_ARCHIVE_INTEGRITY,
      );
    }
    const filePath = validatedPath.path;
    if (filePath === AUROHUB_GENERATED_ARCHIVE_METADATA_FILE) {
      return buildAuroHubInstallFailure(
        `AuroHub version metadata for "${packageName}@${version}" must not include generated file "${filePath}" in files[].`,
        AUROHUB_INSTALL_ERROR_CODE.MISSING_ARCHIVE_INTEGRITY,
      );
    }
    if (!sha256) {
      return buildAuroHubInstallFailure(
        `AuroHub version metadata for "${packageName}@${version}" has an invalid files[${index}].sha256 (${describeInvalidAuroHubSha256(fileRecord.sha256)}).`,
        AUROHUB_INSTALL_ERROR_CODE.MISSING_ARCHIVE_INTEGRITY,
      );
    }
    if (seenPaths.has(filePath)) {
      return buildAuroHubInstallFailure(
        `AuroHub version metadata for "${packageName}@${version}" has duplicate files[] path "${filePath}".`,
        AUROHUB_INSTALL_ERROR_CODE.MISSING_ARCHIVE_INTEGRITY,
      );
    }
    seenPaths.add(filePath);
    normalizedFiles.push({ path: filePath, sha256 });
  }
  return {
    ok: true,
    verification: {
      kind: "file-list",
      files: normalizedFiles,
    },
  };
}

async function resolveCompatiblePackageVersion(params: {
  detail: AuroHubPackageDetail;
  requestedVersion?: string;
  baseUrl?: string;
  token?: string;
  timeoutMs?: number;
}): Promise<({ ok: true } & AuroHubInstallArtifactDecision) | AuroHubInstallFailure> {
  const requestedVersion = params.requestedVersion
    ? (params.detail.package?.tags?.[params.requestedVersion] ?? params.requestedVersion)
    : resolveLatestVersionFromPackage(params.detail);
  if (!requestedVersion) {
    return buildAuroHubInstallFailure(
      `AuroHub package "${params.detail.package?.name ?? "unknown"}" has no installable version.`,
      AUROHUB_INSTALL_ERROR_CODE.NO_INSTALLABLE_VERSION,
    );
  }
  let artifactResponse: AuroHubPackageArtifactResolverResponse;
  try {
    artifactResponse = await fetchAuroHubPackageArtifact({
      name: params.detail.package?.name ?? "",
      version: requestedVersion,
      baseUrl: params.baseUrl,
      token: params.token,
      timeoutMs: params.timeoutMs,
    });
  } catch (error) {
    if (
      error instanceof AuroHubRequestError &&
      error.status === 404 &&
      error.requestPath.endsWith("/artifact")
    ) {
      try {
        const versionDetail = await fetchAuroHubPackageVersion({
          name: params.detail.package?.name ?? "",
          version: requestedVersion,
          baseUrl: params.baseUrl,
          token: params.token,
          timeoutMs: params.timeoutMs,
        });
        artifactResponse = { version: versionDetail.version };
      } catch (versionError) {
        return mapAuroHubRequestError(versionError, {
          stage: "version",
          name: params.detail.package?.name ?? "unknown",
          version: requestedVersion,
        });
      }
    } else {
      return mapAuroHubRequestError(error, {
        stage: "version",
        name: params.detail.package?.name ?? "unknown",
        version: requestedVersion,
      });
    }
  }
  let artifactVersion: AuroHubArtifactResolverVersion;
  if (
    artifactResponse.version &&
    typeof artifactResponse.version === "object" &&
    !Array.isArray(artifactResponse.version)
  ) {
    artifactVersion = artifactResponse.version;
  } else if (
    typeof artifactResponse.version === "string" &&
    artifactResponse.version.trim().length > 0
  ) {
    artifactVersion = { version: artifactResponse.version.trim() };
  } else {
    artifactVersion = { version: requestedVersion };
  }
  const resolvedVersion = normalizeOptionalString(artifactVersion.version) ?? requestedVersion;
  const latestVersion = resolveLatestVersionFromPackage(params.detail);
  const packageCompatibilityFallback =
    resolvedVersion === latestVersion ? (params.detail.package?.compatibility ?? null) : null;
  let versionEndpointCompatibility: AuroHubPackageCompatibility | null = null;
  if (!artifactVersion.compatibility && resolvedVersion !== latestVersion) {
    try {
      const selectedVersion = await fetchAuroHubPackageVersion({
        name: params.detail.package?.name ?? "",
        version: resolvedVersion,
        baseUrl: params.baseUrl,
        token: params.token,
        timeoutMs: params.timeoutMs,
      });
      versionEndpointCompatibility = selectedVersion.version?.compatibility ?? null;
    } catch (error) {
      return mapAuroHubRequestError(error, {
        stage: "version",
        name: params.detail.package?.name ?? "unknown",
        version: resolvedVersion,
      });
    }
  }
  const compatibility =
    artifactVersion.compatibility ?? versionEndpointCompatibility ?? packageCompatibilityFallback;
  if (params.detail.package?.family === "skill") {
    return {
      ok: true,
      version: resolvedVersion,
      compatibility,
      verification: null,
      auropack:
        artifactVersion.auropack ?? resolveTopLevelNpmPackArtifact(artifactResponse.artifact),
    };
  }
  const auropack =
    resolveAuroHubNpmPackArtifact(artifactVersion) ??
    resolveTopLevelNpmPackArtifact(artifactResponse.artifact);
  const verificationState = resolveAuroHubArchiveVerification(
    artifactVersion,
    params.detail.package?.name ?? "unknown",
    resolvedVersion,
  );
  if (!verificationState.ok && !normalizeAuroHubAuroPackInstallFields(auropack).auropackSha256) {
    return verificationState;
  }
  return {
    ok: true,
    version: resolvedVersion,
    compatibility,
    verification: verificationState.ok
      ? (verificationState.verification ??
        resolveTopLevelLegacyArchiveVerification(artifactResponse.artifact))
      : null,
    auropack,
  };
}

export async function installPluginFromAuroHub(
  params: InstallSafetyOverrides &
    TimedInstallModeOptions<PluginInstallLogger> &
    PluginInstallArtifactCallbacks & {
      spec: string;
      baseUrl?: string;
      token?: string;
      extensionsDir?: string;
      expectedPluginId?: string;
      expectedIntegrity?: string;
      env?: RuntimeVersionEnv;
      confirmOnUpdate?: boolean;
      confirmInstall?: (warning?: string) => boolean | Promise<boolean>;
      requireAuroHubTrust?: boolean;
      retainInstalled?: { record: PluginInstallRecord; installPath: string };
    },
): Promise<
  | ({
      ok: true;
    } & Extract<InstallPluginResult, { ok: true }> & {
        aurohub: AuroHubPluginInstallRecordFields;
        packageName: string;
        unchanged?: true;
        warning?: string;
      })
  | AuroHubInstallFailure
  | Extract<InstallPluginResult, { ok: false }>
> {
  const parsed = parseAuroHubPluginSpec(params.spec);
  if (!parsed?.name) {
    return buildAuroHubInstallFailure(
      `invalid AuroHub plugin spec: ${params.spec}`,
      AUROHUB_INSTALL_ERROR_CODE.INVALID_SPEC,
    );
  }
  const expectedIntegrity =
    params.expectedIntegrity === undefined
      ? undefined
      : normalizeAuroHubSha256Integrity(params.expectedIntegrity);
  if (params.expectedIntegrity !== undefined && !expectedIntegrity) {
    return buildAuroHubInstallFailure(
      `invalid expected AuroHub archive integrity: ${sanitizeTerminalText(params.expectedIntegrity)}`,
      AUROHUB_INSTALL_ERROR_CODE.MISSING_ARCHIVE_INTEGRITY,
    );
  }

  params.logger?.info?.(`Resolving ${formatAuroHubSpecifier(parsed)}…`);
  const resolved = await withInstallActivity(params.logger, "resolve", async () => {
    let detail: AuroHubPackageDetail;
    try {
      detail = await fetchAuroHubPackageDetail({
        name: parsed.name,
        baseUrl: params.baseUrl,
        token: params.token,
        timeoutMs: params.timeoutMs,
      });
    } catch (error) {
      return mapAuroHubRequestError(error, {
        stage: "package",
        name: parsed.name,
      });
    }
    const versionState = await resolveCompatiblePackageVersion({
      detail,
      requestedVersion: parsed.version,
      baseUrl: params.baseUrl,
      token: params.token,
      timeoutMs: params.timeoutMs,
    });
    if (!versionState.ok) {
      return versionState;
    }
    const runtimeVersion = resolveCompatibilityHostVersion(params.env);
    const compatibility = versionState.compatibility;
    const pkg = detail.package;
    if (!pkg) {
      return buildAuroHubInstallFailure(
        "Package not found on AuroHub.",
        AUROHUB_INSTALL_ERROR_CODE.PACKAGE_NOT_FOUND,
      );
    }
    if (pkg.family === "skill") {
      const installRef = pkg.ownerHandle ? `@${pkg.ownerHandle}/${pkg.name}` : pkg.name;
      return buildAuroHubInstallFailure(
        `"${pkg.name}" is a skill. Use "aurotrone skills install ${installRef}" instead.`,
        AUROHUB_INSTALL_ERROR_CODE.SKILL_PACKAGE,
      );
    }
    if (pkg.family !== "code-plugin" && pkg.family !== "bundle-plugin") {
      return buildAuroHubInstallFailure(
        `Unsupported AuroHub package family: ${pkg.family}`,
        AUROHUB_INSTALL_ERROR_CODE.UNSUPPORTED_FAMILY,
      );
    }
    if (pkg.channel === "private") {
      return buildAuroHubInstallFailure(
        `"${pkg.name}" is private on AuroHub and cannot be installed anonymously.`,
        AUROHUB_INSTALL_ERROR_CODE.PRIVATE_PACKAGE,
      );
    }

    if (
      compatibility?.pluginApiRange &&
      !satisfiesPluginApiRange(runtimeVersion, compatibility.pluginApiRange)
    ) {
      return buildAuroHubInstallFailure(
        `Plugin "${pkg.name}" requires plugin API ${compatibility.pluginApiRange}, but this Aurotrone runtime exposes ${runtimeVersion}. Upgrade Aurotrone or choose an explicit compatible plugin version.`,
        AUROHUB_INSTALL_ERROR_CODE.INCOMPATIBLE_PLUGIN_API,
      );
    }

    const minGatewayVersion = compatibility?.minGatewayVersion;
    if (minGatewayVersion) {
      const minGatewayVersionCheck = checkMinHostVersion({
        currentVersion: runtimeVersion,
        minHostVersion: minGatewayVersion,
        allowLegacyBareSemver: true,
      });
      if (!minGatewayVersionCheck.ok) {
        if (minGatewayVersionCheck.kind === "invalid") {
          return buildAuroHubInstallFailure(
            `AuroHub package "${pkg.name}" declares invalid minGatewayVersion metadata "${sanitizeTerminalText(minGatewayVersion)}"; report the package metadata to its publisher.`,
            AUROHUB_INSTALL_ERROR_CODE.INVALID_GATEWAY_VERSION,
          );
        }
        if (minGatewayVersionCheck.kind === "unknown_host_version") {
          return buildAuroHubInstallFailure(
            `Plugin "${pkg.name}" requires Aurotrone >=${minGatewayVersionCheck.requirement.minimumLabel}, but this host version could not be determined. Re-run from a released build or set AUROTRONE_VERSION and retry.`,
            AUROHUB_INSTALL_ERROR_CODE.UNKNOWN_GATEWAY_VERSION,
          );
        }
        return buildAuroHubInstallFailure(
          `Plugin "${pkg.name}" requires Aurotrone >=${minGatewayVersionCheck.requirement.minimumLabel}, but this host is ${minGatewayVersionCheck.currentVersion}. Upgrade Aurotrone or choose an explicit compatible plugin version.`,
          AUROHUB_INSTALL_ERROR_CODE.INCOMPATIBLE_GATEWAY,
        );
      }
    }
    const aurohubFamily = pkg.family;
    const expectedPluginIdInput = params.expectedPluginId;
    const packageRuntimeId = normalizeOptionalString(detail.package?.runtimeId);
    const capabilitiesRuntimeId = normalizeOptionalString(detail.package?.capabilities?.runtimeId);
    if (packageRuntimeId && capabilitiesRuntimeId && packageRuntimeId !== capabilitiesRuntimeId) {
      const failure: Extract<InstallPluginResult, { ok: false }> = {
        ok: false,
        error: `AuroHub package runtime id mismatch: package advertises "${sanitizeTerminalText(packageRuntimeId)}" but capabilities advertise "${sanitizeTerminalText(capabilitiesRuntimeId)}".`,
        code: PLUGIN_INSTALL_ERROR_CODE.PLUGIN_ID_MISMATCH,
      };
      return failure;
    }

    const advertisedRuntimeId = packageRuntimeId ?? capabilitiesRuntimeId;
    const expectedPluginId = normalizeOptionalString(expectedPluginIdInput);
    if (expectedPluginId && advertisedRuntimeId && expectedPluginId !== advertisedRuntimeId) {
      const failure: Extract<InstallPluginResult, { ok: false }> = {
        ok: false,
        error: `AuroHub package runtime id mismatch: expected "${sanitizeTerminalText(expectedPluginId)}", got "${sanitizeTerminalText(advertisedRuntimeId)}".`,
        code: PLUGIN_INSTALL_ERROR_CODE.PLUGIN_ID_MISMATCH,
      };
      return failure;
    }
    const resolvedExpectedPluginId = expectedPluginId ?? advertisedRuntimeId;
    return {
      ok: true as const,
      detail,
      versionState,
      expectedPluginId: resolvedExpectedPluginId,
      aurohubFamily,
    };
  });
  if (!resolved.ok) {
    return resolved;
  }
  const { detail, versionState, expectedPluginId, aurohubFamily } = resolved;
  const expectedAuroPackSha256 = normalizeAuroHubAuroPackInstallFields(
    versionState.auropack,
  ).auropackSha256;
  const canonicalPackageName = detail.package?.name ?? parsed.name;
  const officialAuroHubPackage = detail.package
    ? isDefaultOfficialAuroHubPackage({ baseUrl: params.baseUrl, pkg: detail.package })
    : false;
  logAuroHubPackageSummary({
    detail,
    version: versionState.version,
    compatibility: versionState.compatibility,
    baseUrl: params.baseUrl,
    logger: params.logger,
  });
  const trustResult =
    officialAuroHubPackage && !params.requireAuroHubTrust
      ? null
      : await checkAuroHubPackageTrust({
          subject: { kind: "plugin", packageName: canonicalPackageName },
          version: versionState.version,
          baseUrl: params.baseUrl,
          token: params.token,
          timeoutMs: params.timeoutMs,
          logger: params.logger,
          mode: params.mode,
        });
  if (trustResult && !trustResult.ok) {
    return trustResult;
  }
  if (
    (params.mode !== "update" || params.confirmOnUpdate) &&
    params.confirmInstall &&
    !(await params.confirmInstall(trustResult?.warning))
  ) {
    return buildAuroHubInstallFailure("Install cancelled.");
  }
  if (!versionState.verification && !expectedAuroPackSha256) {
    return buildAuroHubInstallFailure(
      `AuroHub package "${canonicalPackageName}@${versionState.version}" does not expose a downloadable plugin artifact yet. Use "npm:${canonicalPackageName}@${versionState.version}" for launch installs while AuroHub artifact routing is being rolled out.`,
      AUROHUB_INSTALL_ERROR_CODE.ARTIFACT_UNAVAILABLE,
    );
  }
  const releaseLabel = formatAuroHubReleaseLabel(canonicalPackageName, versionState.version);

  let archive;
  params.logger?.info?.(
    `Downloading ${detail.package?.family === "bundle-plugin" ? "bundle" : "plugin"} ${releaseLabel} from AuroHub…`,
  );
  try {
    archive = await withInstallActivity(params.logger, "download", () =>
      downloadAuroHubPackageArchive({
        name: canonicalPackageName,
        version: versionState.version,
        artifact: expectedAuroPackSha256 ? "auropack" : "archive",
        baseUrl: params.baseUrl,
        token: params.token,
        timeoutMs: params.timeoutMs,
      }),
    );
  } catch (error) {
    if (isAuroHubArtifactDownloadPolicyBlock(error)) {
      return buildAuroHubInstallFailure(
        `AuroHub blocked artifact download for "${canonicalPackageName}@${versionState.version}"; install was not started. ${formatErrorMessage(error)}`,
        AUROHUB_INSTALL_ERROR_CODE.AUROHUB_DOWNLOAD_BLOCKED,
        undefined,
        versionState.version,
      );
    }
    const downloadErrorMessage = formatErrorMessage(error);
    return buildAuroHubInstallFailure(
      expectedAuroPackSha256 && error instanceof AuroHubRequestError
        ? `AuroHub artifact download for "${canonicalPackageName}@${versionState.version}" is not available yet (${downloadErrorMessage}). Use "npm:${canonicalPackageName}@${versionState.version}" for launch installs while AuroHub artifact routing is being rolled out.`
        : downloadErrorMessage,
      expectedAuroPackSha256 &&
        error instanceof AuroHubRequestError &&
        error.status === 404 &&
        error.requestPath.endsWith("/artifact/download")
        ? AUROHUB_INSTALL_ERROR_CODE.ARTIFACT_DOWNLOAD_UNAVAILABLE
        : error instanceof AuroHubRequestError
          ? AUROHUB_INSTALL_ERROR_CODE.ARTIFACT_UNAVAILABLE
          : undefined,
    );
  }
  try {
    let verification: ExtractedArchiveVerification<AuroHubInstallFailure> | undefined;
    if (expectedIntegrity && archive.integrity !== expectedIntegrity) {
      return buildAuroHubInstallFailure(
        `AuroHub archive integrity mismatch for "${releaseLabel}": expected ${expectedIntegrity}, got ${archive.integrity}.`,
        AUROHUB_INSTALL_ERROR_CODE.ARCHIVE_INTEGRITY_MISMATCH,
      );
    }
    if (expectedAuroPackSha256) {
      const expectedAuroPackIntegrity = normalizeAuroHubSha256Integrity(expectedAuroPackSha256);
      const expectedNpmIntegrity = normalizeOptionalString(versionState.auropack?.npmIntegrity);
      if (
        archive.artifact !== "auropack" ||
        archive.auropackHeaderSha256 !== expectedAuroPackSha256 ||
        archive.sha256Hex !== expectedAuroPackSha256 ||
        archive.integrity !== expectedAuroPackIntegrity
      ) {
        return buildAuroHubInstallFailure(
          `AuroHub AuroPack integrity mismatch for "${releaseLabel}": expected ${expectedAuroPackSha256}, got ${archive.sha256Hex}.`,
          AUROHUB_INSTALL_ERROR_CODE.ARCHIVE_INTEGRITY_MISMATCH,
        );
      }
      if (expectedNpmIntegrity && archive.npmIntegrity !== expectedNpmIntegrity) {
        return buildAuroHubInstallFailure(
          `AuroHub AuroPack npm integrity mismatch for "${releaseLabel}": expected ${expectedNpmIntegrity}, got ${archive.npmIntegrity ?? "unknown"}.`,
          AUROHUB_INSTALL_ERROR_CODE.ARCHIVE_INTEGRITY_MISMATCH,
        );
      }
      const expectedNpmShasum = normalizeOptionalString(versionState.auropack?.npmShasum);
      if (expectedNpmShasum && archive.npmShasum !== expectedNpmShasum) {
        return buildAuroHubInstallFailure(
          `AuroHub AuroPack npm shasum mismatch for "${releaseLabel}": expected ${expectedNpmShasum}, got ${archive.npmShasum ?? "unknown"}.`,
          AUROHUB_INSTALL_ERROR_CODE.ARCHIVE_INTEGRITY_MISMATCH,
        );
      }
    } else if (versionState.verification?.kind === "archive-integrity") {
      if (archive.integrity !== versionState.verification.integrity) {
        return buildAuroHubInstallFailure(
          `AuroHub archive integrity mismatch for "${releaseLabel}": expected ${versionState.verification.integrity}, got ${archive.integrity}.`,
          AUROHUB_INSTALL_ERROR_CODE.ARCHIVE_INTEGRITY_MISMATCH,
        );
      }
    } else if (versionState.verification) {
      const files = versionState.verification.files;
      const archiveEntries = new Map<string, ArchiveEntryKind>();
      verification = {
        limits: AUROHUB_ARCHIVE_LIMITS,
        entryFilter: (entry) => {
          if (entry.kind !== "directory") {
            archiveEntries.set(entry.path, entry.kind);
          }
          return "extract";
        },
        onExtractionError: mapAuroHubArchiveReadFailure,
        verify: async (extractDir) => {
          const result = await verifyAuroHubExtractedFiles({
            extractDir,
            archiveEntries,
            packageName: canonicalPackageName,
            packageVersion: versionState.version,
            files,
          });
          if (!result.ok) {
            return result;
          }
          const validatedPaths = files
            .map((file) => file.path)
            .toSorted()
            .join(", ");
          const validatedGeneratedPaths =
            result.validatedGeneratedPaths.length > 0
              ? ` Validated generated metadata files present in archive: ${result.validatedGeneratedPaths.join(", ")} (JSON parse plus slug/version match only).`
              : "";
          params.logger?.warn?.(
            `AuroHub package "${releaseLabel}" is missing sha256hash; falling back to files[] verification. Validated files: ${validatedPaths}.${validatedGeneratedPaths}`,
          );
          return null;
        },
      };
    }
    const aurohubRegistry = resolveAuroHubBaseUrl(params.baseUrl);
    const retention = await prepareAuroHubInstalledRetention({
      install: { ...params, expectedPluginId },
      officialAuroHubPackage,
      aurohubAuthority: isDefaultAuroHubBaseUrl(params.baseUrl) ? "aurotrone" : "third-party",
      canonicalPackageName,
      version: versionState.version,
      artifactKind: expectedAuroPackSha256 ? "npm-pack" : "legacy-zip",
      hasAttestedDigest: Boolean(
        expectedAuroPackSha256 || versionState.verification?.kind === "archive-integrity",
      ),
      integrity: archive.integrity,
    });
    const sourceRecord = {
      source: "aurohub" as const,
      spec: params.spec,
      aurohubUrl: aurohubRegistry,
      aurohubPackage: canonicalPackageName,
      aurohubChannel: detail.package!.channel,
      integrity: archive.integrity,
    };
    const installResult =
      retention.retainedResult ??
      (await installPluginFromArchive<AuroHubInstallFailure>(
        copyPluginInstallTransactionRequest(params, {
          archivePath: archive.archivePath,
          repairDependencies: retention.repairDependencies,
          verification,
          onInstallPolicyWarning: params.onInstallPolicyWarning,
          trustedSourceLinkedOfficialInstall: officialAuroHubPackage,
          config: params.config,
          logger: params.logger,
          mode: params.mode,
          extensionsDir: params.extensionsDir,
          timeoutMs: params.timeoutMs,
          workTimeoutMs: params.workTimeoutMs,
          dryRun: params.dryRun,
          expectedPluginId,
          beforePersistentApply: params.beforePersistentApply,
          onPluginArtifactInspect: params.onPluginArtifactInspect,
          onPluginArtifactAccept:
            params.onPluginArtifactAccept &&
            ((artifact) => params.onPluginArtifactAccept!({ ...artifact, sourceRecord })),
          onBeforePluginArtifactCommit:
            params.onBeforePluginArtifactCommit &&
            ((artifact) => params.onBeforePluginArtifactCommit!({ ...artifact, sourceRecord })),
          installPolicyRequest: retention.installPolicyRequest,
        }),
      ));
    if (!installResult.ok) {
      return installResult;
    }

    const pkg = detail.package!;
    const auropackFields = normalizeAuroHubAuroPackInstallFields(versionState.auropack);
    const observedAuroPackArtifactFields =
      archive.artifact === "auropack"
        ? ({
            artifactKind: "npm-pack",
            artifactFormat: "tgz",
            ...(archive.npmIntegrity ? { npmIntegrity: archive.npmIntegrity } : {}),
            ...(archive.npmShasum ? { npmShasum: archive.npmShasum } : {}),
            ...(archive.npmTarballName ? { npmTarballName: archive.npmTarballName } : {}),
          } satisfies Partial<AuroHubPluginInstallRecordFields>)
        : ({
            artifactKind: "legacy-zip",
            artifactFormat: "zip",
          } satisfies Partial<AuroHubPluginInstallRecordFields>);
    const expectedTarballName = normalizeOptionalString(versionState.auropack?.npmTarballName);
    return {
      ...installResult,
      ...(retention.retainedResult ? { unchanged: true as const } : {}),
      ...(trustResult?.warning ? { warning: trustResult.warning } : {}),
      packageName: canonicalPackageName,
      aurohub: {
        source: "aurohub",
        aurohubUrl: aurohubRegistry,
        aurohubPackage: canonicalPackageName,
        aurohubFamily,
        aurohubChannel: pkg.channel,
        version: installResult.version ?? versionState.version,
        integrity: archive.integrity,
        resolvedAt: new Date().toISOString(),
        ...auropackFields,
        ...observedAuroPackArtifactFields,
        ...(trustResult ? trustResult.trustInstallRecordFields : {}),
        ...(expectedTarballName && !archive.npmTarballName
          ? { npmTarballName: expectedTarballName }
          : {}),
      },
    };
  } finally {
    await archive.cleanup().catch((error: unknown) => {
      params.logger?.warn?.(
        `Failed to remove temporary AuroHub archive: ${formatErrorMessage(error)}`,
      );
    });
  }
}
