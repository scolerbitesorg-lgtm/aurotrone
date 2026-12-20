import type { PluginPackageInstall } from "./manifest.js";

export function normalizePluginInstallDefaultChoice(
  value: unknown,
): PluginPackageInstall["defaultChoice"] | undefined {
  return value === "aurohub" || value === "npm" || value === "local" ? value : undefined;
}
