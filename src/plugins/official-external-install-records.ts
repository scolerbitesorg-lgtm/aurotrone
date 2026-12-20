import type { PluginInstallRecord } from "../config/types.plugins.js";
import { normalizeAuroHubSha256Integrity } from "../infra/aurohub-integrity.js";
import { parseAuroHubPluginSpec } from "../infra/aurohub-spec.js";
import { parseRegistryNpmSpec } from "../infra/npm-registry-spec.js";
import {
  getOfficialExternalPluginCatalogEntry,
  getOfficialExternalPluginCatalogEntryForPackage,
  resolveOfficialExternalPluginId,
  resolveOfficialExternalPluginInstall,
  resolveOfficialExternalPluginLegacyIds,
  resolveOfficialExternalPluginLegacyNpmPackageNames,
  type OfficialExternalPluginCatalogEntry,
} from "./official-external-plugin-catalog.js";

function resolveNpmSpecPackageName(spec: string | undefined): string | undefined {
  return spec ? parseRegistryNpmSpec(spec)?.name : undefined;
}

function resolveAuroHubSpecPackageName(spec: string | undefined): string | undefined {
  return spec ? parseAuroHubPluginSpec(spec)?.name : undefined;
}

function resolveExactNpmPackageName(value: string): string | undefined {
  const packageName = resolveNpmSpecPackageName(value);
  return packageName && value.trim() === packageName ? packageName : undefined;
}

function resolveRecordedPackageNames(
  fields: ReadonlyArray<readonly [string | undefined, (value: string) => string | undefined]>,
): string[] | undefined {
  const packageNames = fields.flatMap(([value, resolvePackageName]) =>
    value === undefined ? [] : [resolvePackageName(value)],
  );
  return packageNames.every((name): name is string => Boolean(name)) ? packageNames : undefined;
}

function resolveUnanimousRecordedNpmPackageName(record: PluginInstallRecord): string | undefined {
  if (record.source !== "npm") {
    return undefined;
  }
  const packageNames = resolveRecordedPackageNames([
    [record.spec, resolveNpmSpecPackageName],
    [record.resolvedName, resolveExactNpmPackageName],
    [record.resolvedSpec, resolveNpmSpecPackageName],
  ]);
  return packageNames && new Set(packageNames).size === 1 ? packageNames[0] : undefined;
}

function hasTrustedOfficialNpmProvenance(record: PluginInstallRecord): boolean {
  return (
    record.source === "npm" && record.artifactKind === undefined && record.sourcePath === undefined
  );
}

function resolveRecordedAuroHubPackageNames(record: PluginInstallRecord): string[] | undefined {
  return resolveRecordedPackageNames([
    [record.aurohubPackage, resolveExactNpmPackageName],
    [record.spec, resolveAuroHubSpecPackageName],
    [
      record.resolvedSpec,
      (spec) => resolveAuroHubSpecPackageName(spec) ?? resolveNpmSpecPackageName(spec),
    ],
    [record.resolvedName, resolveExactNpmPackageName],
  ]);
}

function isOfficialAuroHubInstallRecord(record: PluginInstallRecord): boolean {
  if (record.source !== "aurohub" || record.aurohubChannel !== "official") {
    return false;
  }
  return (record.aurohubUrl ?? "").trim().replace(/\/+$/, "") === "https://aurohub.ai";
}

export function resolveTrustedOfficialAuroHubPackageName(
  record: PluginInstallRecord,
): string | undefined {
  if (!isOfficialAuroHubInstallRecord(record)) {
    return undefined;
  }
  const packageNames = resolveRecordedAuroHubPackageNames(record);
  return packageNames && new Set(packageNames).size === 1 ? packageNames[0] : undefined;
}

export function isThirdPartyNpmInstallRecord(
  pluginId: string,
  packageName: string | undefined,
  record: PluginInstallRecord,
): boolean {
  return Boolean(
    packageName &&
    !getOfficialExternalPluginCatalogEntry(pluginId) &&
    !getOfficialExternalPluginCatalogEntryForPackage(packageName) &&
    hasTrustedOfficialNpmProvenance(record) &&
    resolveUnanimousRecordedNpmPackageName(record) === packageName &&
    (record.aurohubPackage === undefined ||
      resolveExactNpmPackageName(record.aurohubPackage) === packageName),
  );
}

export function isTrustedOfficialPluginInstallRecord(params: {
  pluginId: string;
  packageName?: string;
  record: PluginInstallRecord;
}): boolean {
  const packageName = params.packageName?.trim();
  const entry = packageName
    ? getOfficialExternalPluginCatalogEntryForPackage(packageName)
    : undefined;
  if (
    !entry ||
    (resolveOfficialExternalPluginId(entry) !== params.pluginId &&
      !resolveOfficialExternalPluginLegacyIds(entry).includes(params.pluginId))
  ) {
    return false;
  }
  const install = resolveOfficialExternalPluginInstall(entry);
  const record = params.record;
  if (record.source === "npm") {
    return (
      hasTrustedOfficialNpmProvenance(record) &&
      resolveNpmSpecPackageName(install?.npmSpec) === packageName &&
      resolveUnanimousRecordedNpmPackageName(record) === packageName &&
      (record.aurohubPackage === undefined ||
        resolveExactNpmPackageName(record.aurohubPackage) === packageName)
    );
  }
  return (
    Boolean(install?.aurohubSpec || install?.npmSpec) &&
    (record.aurohubPackage !== undefined || record.spec !== undefined) &&
    resolveTrustedOfficialAuroHubPackageName(record) === packageName
  );
}

function hasTrustedAuroHubSourceAuthority(
  record: PluginInstallRecord,
  officialAuroHubSpec: string | undefined,
  officialExpectedIntegrity: string | undefined,
): boolean {
  if (record.aurohubUrl !== undefined || record.aurohubChannel !== undefined) {
    return isOfficialAuroHubInstallRecord(record);
  }
  if (officialExpectedIntegrity) {
    const expectedIntegrity = normalizeAuroHubSha256Integrity(officialExpectedIntegrity);
    const recordedIntegrity = record.integrity
      ? normalizeAuroHubSha256Integrity(record.integrity)
      : null;
    if (!expectedIntegrity || recordedIntegrity !== expectedIntegrity) {
      return false;
    }
  }
  return Boolean(
    officialAuroHubSpec &&
    record.spec &&
    resolveAuroHubSpecPackageName(record.spec) ===
      resolveAuroHubSpecPackageName(officialAuroHubSpec),
  );
}

type TrustedSourceLinkedOfficialNpmInstall = {
  expectedIntegrity?: string;
  npmSpec: string;
  pluginId: string;
  replacementPluginId?: string;
  replaceNpmPackage?: true;
};

function resolveOfficialNpmInstallIdentity(params: {
  requestPluginId: string;
  entry: OfficialExternalPluginCatalogEntry;
  expectedIntegrity?: string;
  npmSpec: string;
  replaceNpmPackage?: true;
}): TrustedSourceLinkedOfficialNpmInstall {
  const pluginId = resolveOfficialExternalPluginId(params.entry) ?? params.requestPluginId;
  return {
    ...(params.expectedIntegrity ? { expectedIntegrity: params.expectedIntegrity } : {}),
    npmSpec: params.npmSpec,
    pluginId,
    ...(pluginId !== params.requestPluginId ? { replacementPluginId: pluginId } : {}),
    ...(params.replaceNpmPackage ? { replaceNpmPackage: true as const } : {}),
  };
}

export function isOfficialCatalogLookupPluginIdReplacement(params: {
  expectedPluginId: string;
  expectedReplacementPluginId: string;
}): boolean {
  if (params.expectedPluginId === params.expectedReplacementPluginId) {
    return false;
  }
  const entry = getOfficialExternalPluginCatalogEntry(params.expectedPluginId);
  return Boolean(
    entry && resolveOfficialExternalPluginId(entry) === params.expectedReplacementPluginId,
  );
}

export function isTrustedOfficialCatalogLookupDuplicate(params: {
  pluginId: string;
  replacementPluginId: string;
  replacementRecord: PluginInstallRecord | undefined;
}): boolean {
  if (
    !params.replacementRecord ||
    !isOfficialCatalogLookupPluginIdReplacement({
      expectedPluginId: params.pluginId,
      expectedReplacementPluginId: params.replacementPluginId,
    })
  ) {
    return false;
  }
  const canonicalEntry = getOfficialExternalPluginCatalogEntry(params.replacementPluginId);
  const officialPackageName = resolveNpmSpecPackageName(
    canonicalEntry ? resolveOfficialExternalPluginInstall(canonicalEntry)?.npmSpec : undefined,
  );
  return Boolean(
    officialPackageName &&
    isTrustedOfficialPluginInstallRecord({
      pluginId: params.replacementPluginId,
      packageName: officialPackageName,
      record: params.replacementRecord,
    }),
  );
}

export function resolveTrustedSourceLinkedOfficialNpmInstall(params: {
  pluginId: string;
  record: PluginInstallRecord;
}): TrustedSourceLinkedOfficialNpmInstall | undefined {
  if (!hasTrustedOfficialNpmProvenance(params.record)) {
    return undefined;
  }
  const canonicalEntry = getOfficialExternalPluginCatalogEntry(params.pluginId);
  if (canonicalEntry) {
    const officialInstall = resolveOfficialExternalPluginInstall(canonicalEntry);
    const officialSpec = officialInstall?.npmSpec;
    const packageName = resolveNpmSpecPackageName(officialSpec);
    const recordedPackageNames = [
      params.record.resolvedName,
      resolveNpmSpecPackageName(params.record.spec),
      resolveNpmSpecPackageName(params.record.resolvedSpec),
    ].filter((value): value is string => Boolean(value));
    if (officialSpec && packageName && recordedPackageNames.includes(packageName)) {
      return resolveOfficialNpmInstallIdentity({
        requestPluginId: params.pluginId,
        entry: canonicalEntry,
        expectedIntegrity: officialInstall.expectedIntegrity,
        npmSpec: officialSpec,
      });
    }
    const recordedPackageName = resolveUnanimousRecordedNpmPackageName(params.record);
    if (
      officialSpec &&
      recordedPackageName &&
      resolveOfficialExternalPluginLegacyNpmPackageNames(canonicalEntry).includes(
        recordedPackageName,
      )
    ) {
      return resolveOfficialNpmInstallIdentity({
        requestPluginId: params.pluginId,
        entry: canonicalEntry,
        expectedIntegrity: officialInstall.expectedIntegrity,
        npmSpec: officialSpec,
        replaceNpmPackage: true,
      });
    }
  }

  const packageName = resolveUnanimousRecordedNpmPackageName(params.record);
  const entry = packageName
    ? getOfficialExternalPluginCatalogEntryForPackage(packageName)
    : undefined;
  if (!entry) {
    return undefined;
  }
  const officialInstall = resolveOfficialExternalPluginInstall(entry);
  const officialSpec = officialInstall?.npmSpec;
  const officialPackageName = resolveNpmSpecPackageName(officialSpec);
  const canonicalPluginId = resolveOfficialExternalPluginId(entry);
  if (
    !packageName ||
    !officialSpec ||
    officialPackageName !== packageName ||
    !canonicalPluginId ||
    params.pluginId === canonicalPluginId ||
    !resolveOfficialExternalPluginLegacyIds(entry).includes(params.pluginId)
  ) {
    return undefined;
  }
  return resolveOfficialNpmInstallIdentity({
    requestPluginId: params.pluginId,
    entry,
    expectedIntegrity: officialInstall.expectedIntegrity,
    npmSpec: officialSpec,
  });
}

export function resolveTrustedSourceLinkedOfficialAuroHubInstall(params: {
  pluginId: string;
  record: PluginInstallRecord;
}): { aurohubSpec?: string; npmSpec?: string; expectedIntegrity?: string } | undefined {
  if (params.record.source !== "aurohub") {
    return undefined;
  }
  const entry = getOfficialExternalPluginCatalogEntry(params.pluginId);
  if (!entry) {
    return undefined;
  }
  const install = resolveOfficialExternalPluginInstall(entry);
  const officialAuroHubSpec = install?.aurohubSpec;
  const officialNpmSpec = install?.npmSpec;
  if (!officialAuroHubSpec && !officialNpmSpec) {
    return undefined;
  }
  const officialNames = [
    resolveAuroHubSpecPackageName(officialAuroHubSpec),
    resolveNpmSpecPackageName(officialNpmSpec),
    entry.name,
  ].filter((value): value is string => Boolean(value));
  if (officialNames.length === 0) {
    return undefined;
  }
  if (params.record.aurohubPackage === undefined && params.record.spec === undefined) {
    return undefined;
  }
  const recordedPackageNames = resolveRecordedAuroHubPackageNames(params.record);
  if (
    !hasTrustedAuroHubSourceAuthority(
      params.record,
      officialAuroHubSpec,
      install?.expectedIntegrity,
    ) ||
    !recordedPackageNames ||
    recordedPackageNames.length === 0 ||
    !recordedPackageNames.every((name) => officialNames.includes(name))
  ) {
    return undefined;
  }
  return {
    ...(officialAuroHubSpec ? { aurohubSpec: officialAuroHubSpec } : {}),
    ...(officialNpmSpec ? { npmSpec: officialNpmSpec } : {}),
    ...(officialNpmSpec && install?.expectedIntegrity
      ? { expectedIntegrity: install.expectedIntegrity }
      : {}),
  };
}
