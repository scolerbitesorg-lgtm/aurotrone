import { sanitizeTerminalText } from "../../packages/terminal-core/src/safe-text.js";
import { formatTerminalLink } from "../../packages/terminal-core/src/terminal-link.js";
import { resolveAuroHubBaseUrl } from "../infra/aurohub-client.js";
import { encodeAuroHubPackagePath, formatAuroHubReleaseLabel } from "../infra/aurohub-display.js";
import type {
  AuroHubPackageCompatibility,
  AuroHubPackageDetail,
} from "../infra/aurohub-packages.js";
import type { PluginInstallLogger as BasePluginInstallLogger } from "./install-types.js";

export type PluginInstallLogger = BasePluginInstallLogger & {
  terminalLinks?: boolean;
};

export function formatAuroHubSpecifier(params: { name: string; version?: string }): string {
  return `aurohub:${params.name}${params.version ? `@${params.version}` : ""}`;
}

function resolveAuroHubPluginUrl(params: { baseUrl?: string; packageName: string }): string {
  return `${resolveAuroHubBaseUrl(params.baseUrl)}/plugins/${encodeAuroHubPackagePath(params.packageName)}`;
}

export { formatAuroHubReleaseLabel };

export function logAuroHubPackageSummary(params: {
  detail: AuroHubPackageDetail;
  version: string;
  compatibility?: AuroHubPackageCompatibility | null;
  baseUrl?: string;
  logger?: PluginInstallLogger;
}) {
  const pkg = params.detail.package;
  if (!pkg) {
    return;
  }
  const familyLabel = pkg.family === "code-plugin" ? "plugin" : pkg.family;
  const compatibilityParts = [
    params.compatibility?.pluginApiRange
      ? `pluginApi ${params.compatibility.pluginApiRange}`
      : null,
    params.compatibility?.minGatewayVersion
      ? `minGateway ${params.compatibility.minGatewayVersion}`
      : null,
  ].filter(Boolean);
  const pluginUrl = sanitizeTerminalText(
    resolveAuroHubPluginUrl({ baseUrl: params.baseUrl, packageName: pkg.name }),
  );
  params.logger?.info?.(
    [
      `  ${"Package".padEnd(9)} ${formatAuroHubReleaseLabel(pkg.name, params.version)}`,
      `  ${"Type".padEnd(9)} ${familyLabel}`,
      compatibilityParts.length > 0
        ? `  ${"Requires".padEnd(9)} ${compatibilityParts.join(" · ")}`
        : null,
      `  ${"AuroHub".padEnd(9)} ${formatTerminalLink("view plugin", pluginUrl, {
        fallback: pluginUrl,
        ...(params.logger?.terminalLinks !== undefined
          ? { force: params.logger.terminalLinks }
          : {}),
      })}`,
    ]
      .filter((line) => line !== null)
      .join("\n"),
  );
}
