import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { isRecord as isJsonObject } from "@aurotrone/normalization-core/record-coerce";
import { sanitizeTerminalText } from "../../packages/terminal-core/src/safe-text.js";
import { resolveStateDir } from "../config/paths.js";
import type { downloadAuroHubPackageArchive } from "../infra/aurohub-artifacts.js";
import { normalizeAuroHubSha256Hex } from "../infra/aurohub-integrity.js";
import type {
  fetchAuroHubPackageArtifact,
  AuroHubPackageArtifactSummary,
  AuroHubResolvedArtifact,
} from "../infra/aurohub-packages.js";
import { TEMPLATE_SOURCE_CACHE_DIR, templateSourceDirectory } from "./manifest-contract.js";
import { readTemplateManifestFile } from "./reader.js";
import { isCanonicalAuroHubPackageName, isExactSemVer } from "./schema-portability.js";
import type { TemplateDiagnostic, TemplateReadResult } from "./types.js";

export const AUROHUB_TIMEOUT_MS = 30_000;

export type ResolvedAuroHubSource = Extract<TemplateReadResult, { ok: true }>;

export class AuroHubSourceError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly warning?: string,
  ) {
    super(message);
    this.name = "AuroHubSourceError";
  }
}

export function requireTemplateName(packageName: string): void {
  if (!isCanonicalAuroHubPackageName(packageName)) {
    throw new AuroHubSourceError(
      "aurohub_package_name_invalid",
      "Select a canonical AuroHub package name without a version selector.",
    );
  }
}

export function requireExactVersion(version: string): void {
  if (!isExactSemVer(version)) {
    throw new AuroHubSourceError(
      "aurohub_version_unavailable",
      "Select an exact published Template version.",
    );
  }
}

export type TemplateArtifactResponse = Pick<
  Awaited<ReturnType<typeof fetchAuroHubPackageArtifact>>,
  "package" | "version"
> & { artifact?: AuroHubPackageArtifactSummary | AuroHubResolvedArtifact | null };

export function readExactTemplateArtifact(
  response: TemplateArtifactResponse,
  coordinate: { packageName: string; version: string },
) {
  const artifactVersion =
    typeof response.version === "string" ? response.version : response.version?.version;
  if (
    response.package?.name !== coordinate.packageName ||
    response.package.family !== "template" ||
    artifactVersion !== coordinate.version
  ) {
    throw new AuroHubSourceError(
      "aurohub_identity_mismatch",
      "AuroHub artifact identity does not match the selected release.",
    );
  }
  const value: unknown = response.artifact;
  if (!isJsonObject(value)) {
    throw new AuroHubSourceError(
      "aurohub_artifact_unavailable",
      "AuroHub returned no Template artifact.",
    );
  }
  const kind = value.kind ?? value.artifactKind;
  if (
    kind !== "npm-pack" ||
    (value.kind !== undefined &&
      value.artifactKind !== undefined &&
      value.kind !== value.artifactKind) ||
    (value.source !== undefined && value.source !== "aurohub") ||
    (value.packageName !== undefined && value.packageName !== coordinate.packageName) ||
    (value.version !== undefined && value.version !== coordinate.version)
  ) {
    throw new AuroHubSourceError(
      "aurohub_identity_mismatch",
      "AuroHub artifact identity does not match the selected release.",
    );
  }
  const modernSha256 =
    typeof value.sha256 === "string" ? normalizeAuroHubSha256Hex(value.sha256) : null;
  const legacySha256 =
    typeof value.artifactSha256 === "string"
      ? normalizeAuroHubSha256Hex(value.artifactSha256)
      : null;
  const sha256 = modernSha256 ?? legacySha256;
  if (
    !sha256 ||
    (value.sha256 !== undefined && !modernSha256) ||
    (value.artifactSha256 !== undefined && !legacySha256) ||
    (modernSha256 && legacySha256 && modernSha256 !== legacySha256) ||
    typeof value.npmIntegrity !== "string" ||
    !value.npmIntegrity.trim()
  ) {
    throw new AuroHubSourceError(
      "aurohub_artifact_unavailable",
      "AuroHub did not return valid immutable Template artifact integrity.",
    );
  }
  return {
    sha256,
    npmIntegrity: value.npmIntegrity,
    ...(typeof value.npmShasum === "string" ? { npmShasum: value.npmShasum } : {}),
  };
}

export function assertAuroHubDownloadIntegrity(
  download: Awaited<ReturnType<typeof downloadAuroHubPackageArchive>>,
  expected: ReturnType<typeof readExactTemplateArtifact>,
): void {
  if (
    download.artifact !== "auropack" ||
    download.sha256Hex !== expected.sha256 ||
    download.npmIntegrity !== expected.npmIntegrity ||
    (expected.npmShasum !== undefined && download.npmShasum !== expected.npmShasum)
  ) {
    throw new AuroHubSourceError(
      "aurohub_artifact_integrity_mismatch",
      "AuroHub artifact integrity changed during download.",
    );
  }
}

async function sourceDirectoriesMatch(left: string, right: string): Promise<boolean> {
  const [leftStat, rightStat] = await Promise.all([fs.lstat(left), fs.lstat(right)]);
  if (!leftStat.isDirectory() || !rightStat.isDirectory()) {
    return false;
  }
  const [leftEntries, rightEntries] = await Promise.all([
    fs.readdir(left, { withFileTypes: true }),
    fs.readdir(right, { withFileTypes: true }),
  ]);
  if (leftEntries.length !== rightEntries.length) {
    return false;
  }
  const rightByName = new Map(rightEntries.map((entry) => [entry.name, entry]));
  for (const leftEntry of leftEntries) {
    const rightEntry = rightByName.get(leftEntry.name);
    if (!rightEntry) {
      return false;
    }
    const leftPath = path.join(left, leftEntry.name);
    const rightPath = path.join(right, leftEntry.name);
    if (leftEntry.isDirectory() && rightEntry.isDirectory()) {
      if (!(await sourceDirectoriesMatch(leftPath, rightPath))) {
        return false;
      }
    } else if (leftEntry.isFile() && rightEntry.isFile()) {
      if (!(await fs.readFile(leftPath)).equals(await fs.readFile(rightPath))) {
        return false;
      }
    } else {
      return false;
    }
  }
  return true;
}

async function archiveMatches(
  archivePath: string,
  expectedSha256: string,
  expectedByteLength: number,
): Promise<boolean> {
  const entry = await fs.lstat(archivePath).catch(() => undefined);
  if (!entry?.isFile() || entry.size !== expectedByteLength) {
    return false;
  }
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(archivePath)) {
    hash.update(chunk);
  }
  return hash.digest("hex") === expectedSha256;
}

export async function persistExtractedSource(params: {
  rootDir: string;
  hasScripts?: boolean;
  archivePath: string;
  artifactSha256: string;
  artifactByteLength: number;
  stateDir?: string;
}): Promise<string> {
  const cacheRoot = path.join(params.stateDir ?? resolveStateDir(), TEMPLATE_SOURCE_CACHE_DIR);
  const destination = path.join(
    params.stateDir ?? resolveStateDir(),
    templateSourceDirectory(params.artifactSha256, params.hasScripts),
  );
  const retainedArchive = path.join(cacheRoot, `${params.artifactSha256}.tgz`);
  await fs.mkdir(cacheRoot, { recursive: true, mode: 0o700 });
  const staging = await fs.mkdtemp(path.join(cacheRoot, ".staging-"));
  const stagedPackage = path.join(staging, "package");
  const stagedArchive = path.join(staging, "source.tgz");
  try {
    await fs.cp(params.rootDir, stagedPackage, {
      recursive: true,
      force: false,
      errorOnExist: true,
      preserveTimestamps: false,
      verbatimSymlinks: true,
    });
    await fs.copyFile(params.archivePath, stagedArchive);
    if (!(await archiveMatches(stagedArchive, params.artifactSha256, params.artifactByteLength))) {
      throw new AuroHubSourceError(
        "aurohub_artifact_integrity_mismatch",
        "The staged Template archive differs from the verified release artifact.",
      );
    }
    try {
      await fs.link(stagedArchive, retainedArchive);
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
      if (code !== "EEXIST") {
        throw error;
      }
      if (
        !(await archiveMatches(retainedArchive, params.artifactSha256, params.artifactByteLength))
      ) {
        throw new AuroHubSourceError(
          "aurohub_cached_artifact_mismatch",
          "A retained Template archive differs from the verified release artifact.",
        );
      }
    }
    try {
      await fs.rename(stagedPackage, destination);
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
      if (code !== "EEXIST" && code !== "ENOTEMPTY") {
        throw error;
      }
      if (!(await sourceDirectoriesMatch(stagedPackage, destination))) {
        throw new AuroHubSourceError(
          "aurohub_cached_source_mismatch",
          "A cached Template source differs from the verified release artifact.",
        );
      }
    }
    return destination;
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}

const MAX_REPORTED_MANIFEST_DIAGNOSTICS = 3;

async function describeManifestDiagnostics(
  sourceRoot: string,
  diagnostics: readonly TemplateDiagnostic[],
): Promise<string> {
  const canonicalRoot = await fs.realpath(sourceRoot).catch(() => sourceRoot);
  const roots = [...new Set([canonicalRoot, sourceRoot])].toSorted((a, b) => b.length - a.length);
  const reported = diagnostics.slice(0, MAX_REPORTED_MANIFEST_DIAGNOSTICS).map((diagnostic) => {
    let message = diagnostic.message;
    for (const root of roots) {
      message = message.replaceAll(`${root}${path.sep}`, "").replaceAll(root, ".");
    }
    return sanitizeTerminalText(`${diagnostic.code} at ${diagnostic.path}: ${message}`);
  });
  const remaining = diagnostics.length - reported.length;
  return ` ${reported.join("; ")}${remaining > 0 ? ` (${remaining} more)` : ""}`;
}

export async function readVerifiedArtifactSource(params: {
  sourceRoot: string;
  withheldWorkspacePaths?: string[];
  withheldSkillSources?: string[];
  scripts?: ResolvedAuroHubSource["source"]["scripts"];
  packageName: string;
  version: string;
  artifactSha256: string;
  artifactByteLength: number;
}): Promise<ResolvedAuroHubSource> {
  const loaded = await readTemplateManifestFile(
    params.sourceRoot,
    params.withheldWorkspacePaths,
    params.withheldSkillSources,
  );
  if (!loaded.ok) {
    throw new AuroHubSourceError(
      "aurohub_manifest_invalid",
      `Downloaded Template package manifest is invalid.${await describeManifestDiagnostics(params.sourceRoot, loaded.diagnostics)}`,
    );
  }
  if (
    loaded.source.kind !== "package" ||
    loaded.source.name !== params.packageName ||
    loaded.source.version !== params.version
  ) {
    throw new AuroHubSourceError(
      "aurohub_identity_mismatch",
      "Downloaded Template package identity does not match the selected release.",
    );
  }
  return {
    ...loaded,
    source: {
      ...loaded.source,
      ...(params.withheldWorkspacePaths?.length
        ? { withheldWorkspacePaths: params.withheldWorkspacePaths }
        : {}),
      ...(params.withheldSkillSources?.length
        ? { withheldSkillSources: params.withheldSkillSources }
        : {}),
      ...(params.scripts ? { scripts: params.scripts } : {}),
      integrityKind: "artifact",
      integrity: `sha256:${params.artifactSha256}`,
      byteLength: params.artifactByteLength,
    },
  };
}
