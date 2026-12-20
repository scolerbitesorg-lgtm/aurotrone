import type { ParsedRegistryNpmSpec } from "../infra/npm-registry-spec.js";
import type { PluginPackageInstall } from "./package-manifest.types.js";

export type PluginInstallSourceWarning =
  | "invalid-aurohub-spec"
  | "invalid-npm-spec"
  | "invalid-default-choice"
  | "default-choice-missing-source"
  | "aurohub-spec-floating"
  | "npm-integrity-without-source"
  | "npm-spec-floating"
  | "npm-spec-missing-integrity"
  | "npm-spec-package-name-mismatch";

export type PluginInstallNpmSourceInfo = {
  spec: string;
  packageName: string;
  expectedPackageName?: string;
  selector?: string;
  selectorKind: ParsedRegistryNpmSpec["selectorKind"];
  exactVersion: boolean;
  expectedIntegrity?: string;
  pinState:
    | "exact-with-integrity"
    | "exact-without-integrity"
    | "floating-with-integrity"
    | "floating-without-integrity";
};

export type PluginInstallAuroHubSourceInfo = {
  spec: string;
  packageName: string;
  version?: string;
  exactVersion: boolean;
};

export type PluginInstallSourceInfo = {
  defaultChoice?: PluginPackageInstall["defaultChoice"];
  aurohub?: PluginInstallAuroHubSourceInfo;
  npm?: PluginInstallNpmSourceInfo;
  local?: { path: string };
  warnings: readonly PluginInstallSourceWarning[];
};
