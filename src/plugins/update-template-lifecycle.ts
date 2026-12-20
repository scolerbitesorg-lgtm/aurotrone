import { parseAuroHubPluginSpec } from "../infra/aurohub-spec.js";
import { formatErrorMessage } from "../infra/errors.js";
import { withAuroPackageLifecycleLease } from "../state/auro-package-lifecycle-lease.js";

type AuroHubInstallRecord = {
  source?: string;
  aurohubPackage?: string;
  spec?: string;
  resolvedSpec?: string;
};

export function resolveRecordedAuroHubPackage(record: AuroHubInstallRecord): string | undefined {
  if (record.source !== "aurohub") {
    return undefined;
  }
  return (
    record.aurohubPackage ??
    parseAuroHubPluginSpec(record.spec ?? "")?.name ??
    parseAuroHubPluginSpec(record.resolvedSpec ?? "")?.name
  );
}

export async function runPluginUpdateWithAuroHubLease<T>(params: {
  pluginId: string;
  aurohubPackage?: string;
  dryRun: boolean;
  beforePersistentEffect?: () => void;
  run: () => Promise<T>;
}): Promise<T | { kind: "exception"; message: string; error: unknown }> {
  try {
    if (!params.aurohubPackage || params.dryRun) {
      return await params.run();
    }
    return await withAuroPackageLifecycleLease(
      { kind: "plugin", source: "aurohub", ref: params.aurohubPackage },
      async () => {
        params.beforePersistentEffect?.();
        return await params.run();
      },
    );
  } catch (error) {
    return {
      kind: "exception",
      message: `Failed to ${params.dryRun ? "check" : "update"} ${params.pluginId}: ${formatErrorMessage(error)}`,
      error,
    };
  }
}
