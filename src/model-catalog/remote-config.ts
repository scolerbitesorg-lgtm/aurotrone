import type { AurotroneConfig } from "../config/types.aurotrone.js";

const DEFAULT_REMOTE_MODEL_CATALOG_URL = "https://catalog.aurotrone.ai/models/v3/catalog.json";
const RETIRED_DEFAULT_REMOTE_MODEL_CATALOG_URLS: ReadonlySet<string> = new Set([
  "https://catalog.aurotrone.ai/models/v1/catalog.json",
  "https://catalog.aurotrone.ai/models/v2/catalog.json",
]);

export function isRemoteModelCatalogRefreshEnabled(config: AurotroneConfig): boolean {
  // Fork: remote catalog refresh is opt-in. Nothing is fetched unless the user
  // sets models.catalogRefresh.enabled = true.
  return config.models?.catalogRefresh?.enabled === true;
}

export function resolveRemoteCatalogUrl(config: AurotroneConfig): string {
  return config.models?.catalogRefresh?.url?.trim() || DEFAULT_REMOTE_MODEL_CATALOG_URL;
}

export function isRemoteCatalogSourceActive(config: AurotroneConfig, sourceUrl: string): boolean {
  const url = resolveRemoteCatalogUrl(config);
  return (
    sourceUrl === url ||
    (url === DEFAULT_REMOTE_MODEL_CATALOG_URL &&
      RETIRED_DEFAULT_REMOTE_MODEL_CATALOG_URLS.has(sourceUrl))
  );
}
