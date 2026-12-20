import { normalizeOptionalString } from "@aurotrone/normalization-core/string-coerce";
import { normalizeAuroHubSha256Integrity } from "../infra/aurohub-integrity.js";
import { parseAuroHubPluginSpec } from "../infra/aurohub-spec.js";
import { isExactSemverVersion, parseRegistryNpmSpec } from "../infra/npm-registry-spec.js";
import type {
  PluginInstallSourceInfo,
  PluginInstallSourceWarning,
  PluginInstallNpmSourceInfo,
  PluginInstallAuroHubSourceInfo,
} from "./install-source-info.types.js";
import type { PluginPackageInstall } from "./package-manifest.types.js";
import { normalizePluginInstallDefaultChoice } from "./plugin-install-default-choice.js";

export type { PluginInstallSourceInfo } from "./install-source-info.types.js";

function normalizeExpectedPackageName(value: string | null | undefined): string | undefined {
  const expected = normalizeOptionalString(value);
  if (!expected) {
    return undefined;
  }
  return parseRegistryNpmSpec(expected)?.name ?? expected;
}

export function describePluginInstallSource(
  install: PluginPackageInstall,
  options?: { expectedPackageName?: string | null },
): PluginInstallSourceInfo {
  const aurohubSpec = normalizeOptionalString(install.aurohubSpec);
  const npmSpec = normalizeOptionalString(install.npmSpec);
  const localPath = normalizeOptionalString(install.localPath);
  const defaultChoice = normalizePluginInstallDefaultChoice(install.defaultChoice);
  const expectedIntegrity = normalizeOptionalString(install.expectedIntegrity);
  const expectedPackageName = normalizeExpectedPackageName(options?.expectedPackageName);
  const warnings: PluginInstallSourceWarning[] = [];
  let aurohub: PluginInstallAuroHubSourceInfo | undefined;
  let npm: PluginInstallNpmSourceInfo | undefined;

  if (install.defaultChoice !== undefined && !defaultChoice) {
    warnings.push("invalid-default-choice");
  }

  if (aurohubSpec) {
    const parsed = parseAuroHubPluginSpec(aurohubSpec);
    if (parsed) {
      const exactVersion = parsed.version ? isExactSemverVersion(parsed.version) : false;
      if (!exactVersion) {
        warnings.push("aurohub-spec-floating");
      }
      aurohub = {
        spec: aurohubSpec,
        packageName: parsed.name,
        ...(parsed.version ? { version: parsed.version } : {}),
        exactVersion,
      };
    } else {
      warnings.push("invalid-aurohub-spec");
    }
  }

  if (npmSpec) {
    const parsed = parseRegistryNpmSpec(npmSpec);
    if (parsed) {
      const exactVersion = parsed.selectorKind === "exact-version";
      const hasIntegrity = Boolean(expectedIntegrity);
      if (!exactVersion) {
        warnings.push("npm-spec-floating");
      }
      if (!hasIntegrity) {
        warnings.push("npm-spec-missing-integrity");
      }
      if (expectedPackageName && parsed.name !== expectedPackageName) {
        warnings.push("npm-spec-package-name-mismatch");
      }
      npm = {
        spec: parsed.raw,
        packageName: parsed.name,
        ...(expectedPackageName && parsed.name !== expectedPackageName
          ? { expectedPackageName }
          : {}),
        selectorKind: parsed.selectorKind,
        exactVersion,
        pinState: `${exactVersion ? "exact" : "floating"}-${hasIntegrity ? "with" : "without"}-integrity`,
        ...(parsed.selector ? { selector: parsed.selector } : {}),
        ...(expectedIntegrity ? { expectedIntegrity } : {}),
      };
    } else {
      warnings.push("invalid-npm-spec");
    }
  }
  if (
    (defaultChoice === "aurohub" && !aurohub) ||
    (defaultChoice === "npm" && !npm) ||
    (defaultChoice === "local" && !localPath)
  ) {
    warnings.push("default-choice-missing-source");
  }
  const hasAuroHubIntegrity =
    !npmSpec && aurohub && expectedIntegrity && normalizeAuroHubSha256Integrity(expectedIntegrity);
  if (expectedIntegrity && !npm && !hasAuroHubIntegrity) {
    warnings.push("npm-integrity-without-source");
  }

  return {
    ...(defaultChoice ? { defaultChoice } : {}),
    ...(aurohub ? { aurohub } : {}),
    ...(npm ? { npm } : {}),
    ...(localPath ? { local: { path: localPath } } : {}),
    warnings,
  };
}
