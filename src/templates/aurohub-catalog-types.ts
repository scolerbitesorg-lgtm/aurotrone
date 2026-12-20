import type { TemplatesCatalogDetailResult } from "../../packages/gateway-protocol/src/schema/templates.js";

export type AuroHubTemplateCatalogEntry = {
  packageName: string;
  displayName: string;
  summary?: string;
  iconUrl?: string;
  latestVersion?: string;
  channel: "official" | "community";
  official: boolean;
  ownerHandle: string;
  downloads: number;
  installs: number;
  featuredAt?: number;
  updatedAtMs: number;
};
export type AuroHubTemplateCatalogOverview = {
  featured: AuroHubTemplateCatalogEntry[];
  sections: Array<{
    category: string;
    entries: AuroHubTemplateCatalogEntry[];
    additionalEntries?: AuroHubTemplateCatalogEntry[];
  }>;
};
export type AuroHubTemplateCatalogDetail = AuroHubTemplateCatalogEntry & {
  version: string;
  agentId: string;
  agentName?: string;
  agentDescription?: string;
  workspaceFiles: number;
  skills: number;
  plugins: number;
  mcpServers: number;
  scheduledJobs: number;
  contents: NonNullable<TemplatesCatalogDetailResult["detail"]["contents"]>;
  createdAtMs?: number;
  categories?: string[];
  security?: NonNullable<TemplatesCatalogDetailResult["detail"]["security"]>;
};
