import type { persistPluginInstall } from "../../plugins/install-persistence.js";
import { metadataSnapshot } from "../../plugins/management-service.test-helpers.js";

export function auroHubInstallResult(pluginId: string, aurohubPackage: string, official = false) {
  const version = "1.2.3";
  return {
    ok: true,
    pluginId,
    targetDir: `/tmp/${pluginId}`,
    version,
    ...(official ? { extensions: ["index.js"], packageName: aurohubPackage } : {}),
    aurohub: {
      source: "aurohub",
      aurohubUrl: "https://aurohub.ai",
      aurohubPackage,
      aurohubFamily: "code-plugin",
      version,
      ...(official
        ? {
            aurohubChannel: "official",
            integrity: "sha512-demo",
            resolvedAt: "2026-03-22T12:00:00.000Z",
          }
        : {}),
    },
  };
}

export function committedPluginMetadata(
  params: Parameters<typeof persistPluginInstall>[0] | undefined,
) {
  if (!params) {
    throw new Error("Expected plugin persistence before installed metadata inspection");
  }
  return metadataSnapshot({
    id: params.pluginId,
    name: params.pluginId,
    origin: "global",
    enabled: true,
    installRecord: params.install,
  });
}
