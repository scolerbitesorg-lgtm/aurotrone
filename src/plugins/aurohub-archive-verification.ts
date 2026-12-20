import {
  ARCHIVE_LIMIT_ERROR_CODE,
  ArchiveLimitError,
  ArchiveSecurityError,
  DEFAULT_MAX_ENTRY_BYTES,
  type ArchiveEntryKind,
} from "../infra/archive.js";
import { sha256File } from "../infra/directory-durability.js";
import { formatErrorMessage } from "../infra/errors.js";
import { root } from "../infra/fs-safe.js";
import {
  buildAuroHubInstallFailure,
  AUROHUB_INSTALL_ERROR_CODE,
  type AuroHubInstallFailure,
} from "./aurohub-error-codes.js";

export type AuroHubFileVerificationEntry = {
  path: string;
  sha256: string;
};

export const AUROHUB_GENERATED_ARCHIVE_METADATA_FILE = "_meta.json";

function validateAuroHubArchiveMetaJson(params: {
  packageName: string;
  version: string;
  bytes: Buffer;
}): AuroHubInstallFailure | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(params.bytes.toString("utf8"));
  } catch {
    return buildAuroHubInstallFailure(
      `AuroHub archive contents do not match files[] metadata for "${params.packageName}@${params.version}": _meta.json is not valid JSON.`,
      AUROHUB_INSTALL_ERROR_CODE.ARCHIVE_INTEGRITY_MISMATCH,
    );
  }
  if (!parsed || typeof parsed !== "object") {
    return buildAuroHubInstallFailure(
      `AuroHub archive contents do not match files[] metadata for "${params.packageName}@${params.version}": _meta.json is not a JSON object.`,
      AUROHUB_INSTALL_ERROR_CODE.ARCHIVE_INTEGRITY_MISMATCH,
    );
  }
  const record = parsed as { slug?: unknown; version?: unknown }; // SAFETY: The object guard above establishes a record; fields remain unknown and are compared directly.
  if (record.slug !== params.packageName) {
    return buildAuroHubInstallFailure(
      `AuroHub archive contents do not match files[] metadata for "${params.packageName}@${params.version}": _meta.json slug does not match the package name.`,
      AUROHUB_INSTALL_ERROR_CODE.ARCHIVE_INTEGRITY_MISMATCH,
    );
  }
  if (record.version !== params.version) {
    return buildAuroHubInstallFailure(
      `AuroHub archive contents do not match files[] metadata for "${params.packageName}@${params.version}": _meta.json version does not match the package version.`,
      AUROHUB_INSTALL_ERROR_CODE.ARCHIVE_INTEGRITY_MISMATCH,
    );
  }
  return null;
}

export function mapAuroHubArchiveReadFailure(error: unknown): AuroHubInstallFailure {
  let message =
    "AuroHub archive fallback verification failed while reading the downloaded archive.";
  if (error instanceof ArchiveLimitError) {
    const messages: Partial<Record<ArchiveLimitError["code"], string>> = {
      [ARCHIVE_LIMIT_ERROR_CODE.ENTRY_COUNT_EXCEEDS_LIMIT]:
        "AuroHub archive fallback verification exceeded the archive entry limit.",
      [ARCHIVE_LIMIT_ERROR_CODE.ARCHIVE_SIZE_EXCEEDS_LIMIT]:
        "AuroHub archive fallback verification rejected the downloaded archive because it exceeds the ZIP archive size limit.",
      [ARCHIVE_LIMIT_ERROR_CODE.EXTRACTED_SIZE_EXCEEDS_LIMIT]:
        "AuroHub archive fallback verification exceeded the total extracted-size limit.",
      [ARCHIVE_LIMIT_ERROR_CODE.ENTRY_EXTRACTED_SIZE_EXCEEDS_LIMIT]:
        "AuroHub archive fallback verification exceeded the per-file size limit.",
    };
    message = messages[error.code] ?? message;
  } else if (error instanceof ArchiveSecurityError) {
    message = `AuroHub archive fallback verification rejected the downloaded archive: ${formatErrorMessage(error)}`;
  }
  return buildAuroHubInstallFailure(message, AUROHUB_INSTALL_ERROR_CODE.ARCHIVE_INTEGRITY_MISMATCH);
}

export async function verifyAuroHubExtractedFiles(params: {
  extractDir: string;
  archiveEntries: ReadonlyMap<string, ArchiveEntryKind>;
  packageName: string;
  packageVersion: string;
  files: AuroHubFileVerificationEntry[];
}): Promise<{ ok: true; validatedGeneratedPaths: string[] } | AuroHubInstallFailure> {
  try {
    const extracted = await root(params.extractDir);
    const actualFiles = new Map<string, string | undefined>();
    const validatedGeneratedPaths: string[] = [];
    for (const [relativePath, kind] of params.archiveEntries) {
      actualFiles.set(relativePath, undefined);
      if (kind !== "file") {
        continue;
      }
      if (relativePath === AUROHUB_GENERATED_ARCHIVE_METADATA_FILE) {
        const metaFailure = validateAuroHubArchiveMetaJson({
          packageName: params.packageName,
          version: params.packageVersion,
          bytes: await extracted.readBytes(relativePath, { maxBytes: DEFAULT_MAX_ENTRY_BYTES }),
        });
        if (metaFailure) {
          return metaFailure;
        }
        validatedGeneratedPaths.push(relativePath);
        actualFiles.delete(relativePath);
        continue;
      }
      await using opened = await extracted.open(`./${relativePath}`);
      const { digest } = await sha256File(opened.handle, { maxBytes: DEFAULT_MAX_ENTRY_BYTES });
      actualFiles.set(relativePath, digest);
    }
    for (const file of params.files) {
      const actualSha256 = actualFiles.get(file.path);
      if (!actualSha256) {
        return buildAuroHubInstallFailure(
          `AuroHub archive contents do not match files[] metadata for "${params.packageName}@${params.packageVersion}": missing "${file.path}".`,
          AUROHUB_INSTALL_ERROR_CODE.ARCHIVE_INTEGRITY_MISMATCH,
        );
      }
      if (actualSha256 !== file.sha256) {
        return buildAuroHubInstallFailure(
          `AuroHub archive contents do not match files[] metadata for "${params.packageName}@${params.packageVersion}": expected ${file.path} to hash to ${file.sha256}, got ${actualSha256}.`,
          AUROHUB_INSTALL_ERROR_CODE.ARCHIVE_INTEGRITY_MISMATCH,
        );
      }
      actualFiles.delete(file.path);
    }
    let unexpectedFile: string | undefined;
    for (const file of actualFiles.keys()) {
      if (unexpectedFile === undefined || file < unexpectedFile) {
        unexpectedFile = file;
      }
    }
    if (unexpectedFile) {
      return buildAuroHubInstallFailure(
        `AuroHub archive contents do not match files[] metadata for "${params.packageName}@${params.packageVersion}": unexpected file "${unexpectedFile}".`,
        AUROHUB_INSTALL_ERROR_CODE.ARCHIVE_INTEGRITY_MISMATCH,
      );
    }
    return {
      ok: true,
      validatedGeneratedPaths,
    };
  } catch (error) {
    return mapAuroHubArchiveReadFailure(error);
  }
}
