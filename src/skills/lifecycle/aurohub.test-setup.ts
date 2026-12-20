import { expect } from "vitest";
import {
  archiveCleanupMock,
  downloadAuroHubGitHubSkillArchiveMock,
  downloadAuroHubSkillArchiveMock,
  downloadAuroHubSkillArchiveUrlMock,
  evaluateSkillInstallPolicyMock,
  fetchAuroHubSkillDetailMock,
  fetchAuroHubSkillInstallResolutionMock,
  fetchAuroHubSkillSecurityVerdictsMock,
  fetchAuroHubSkillVerificationMock,
  installPackageDirMock,
  isDefaultAuroHubBaseUrlMock,
  mockDefaultPackageInstall,
  pathExistsMock,
  reportAuroHubSkillInstallTelemetryMock,
  resolveAuroHubBaseUrlMock,
  searchAuroHubSkillsMock,
  withExtractedArchiveRootMock,
} from "./aurohub.test-support.js";

export function resetAuroHubSkillTestMocks(workspaceDir: string): void {
  fetchAuroHubSkillDetailMock.mockReset();
  fetchAuroHubSkillInstallResolutionMock.mockReset();
  fetchAuroHubSkillVerificationMock.mockReset();
  fetchAuroHubSkillSecurityVerdictsMock.mockReset();
  downloadAuroHubSkillArchiveMock.mockReset();
  downloadAuroHubSkillArchiveUrlMock.mockReset();
  downloadAuroHubGitHubSkillArchiveMock.mockReset();
  reportAuroHubSkillInstallTelemetryMock.mockReset();
  resolveAuroHubBaseUrlMock.mockReset();
  isDefaultAuroHubBaseUrlMock.mockReset();
  searchAuroHubSkillsMock.mockReset();
  archiveCleanupMock.mockReset();
  withExtractedArchiveRootMock.mockReset();
  installPackageDirMock.mockReset();
  evaluateSkillInstallPolicyMock.mockReset();
  pathExistsMock.mockReset();

  resolveAuroHubBaseUrlMock.mockImplementation((baseUrl?: string) =>
    (baseUrl ?? "https://aurohub.ai").replace(/\/+$/, ""),
  );
  isDefaultAuroHubBaseUrlMock.mockImplementation(
    (baseUrl?: string) => !baseUrl || baseUrl.replace(/\/+$/, "") === "https://aurohub.ai",
  );
  pathExistsMock.mockImplementation(async (input: string) => input.endsWith("SKILL.md"));
  fetchAuroHubSkillDetailMock.mockResolvedValue({
    skill: {
      slug: "agentreceipt",
      displayName: "AgentReceipt",
      createdAt: 1,
      updatedAt: 2,
    },
    latestVersion: {
      version: "1.0.0",
      createdAt: 3,
    },
  });
  fetchAuroHubSkillInstallResolutionMock.mockResolvedValue({
    ok: true,
    slug: "agentreceipt",
    installKind: "archive",
    archive: {
      version: "1.0.0",
      downloadUrl: "https://aurohub.ai/api/v1/download?slug=agentreceipt&version=1.0.0",
    },
  });
  fetchAuroHubSkillVerificationMock.mockResolvedValue({
    schema: "aurohub.skill.verify.v1",
    ok: true,
    decision: "pass",
    reasons: [],
    card: { available: true, sha256: "card-sha" },
    artifact: { sourceFingerprint: "source-fp" },
    provenance: { source: "unavailable" },
    security: { status: "clean", signals: { staticScan: { engineVersion: "v2.4.24" } } },
    signature: { status: "unsigned" },
  });
  fetchAuroHubSkillSecurityVerdictsMock.mockImplementation(
    async (params: { items: Array<{ slug: string; ownerHandle?: string; version: string }> }) => ({
      schema: "aurohub.skill.security-verdicts.v1",
      items: params.items.map((item) => ({
        ok: true,
        decision: "pass",
        reasons: [],
        requestedSlug: item.slug,
        requestedVersion: item.version,
        slug: item.slug,
        version: item.version,
        displayName: "Agent Receipt",
        ...(item.ownerHandle ? { publisherHandle: item.ownerHandle } : {}),
        overview: "No security concerns found in this fixture release.",
        securityAuditUrl: `https://aurohub.ai/${item.ownerHandle ?? "aurotrone"}/skills/${item.slug}/security-audit?version=${item.version}`,
        security: {
          status: "clean",
          passed: true,
        },
      })),
    }),
  );
  const archive = {
    archivePath: "/tmp/agentreceipt.zip",
    integrity: "sha256-test",
    sha256Hex: "a".repeat(64),
    artifact: "archive",
    cleanup: archiveCleanupMock,
  };
  downloadAuroHubSkillArchiveMock.mockResolvedValue(archive);
  downloadAuroHubSkillArchiveUrlMock.mockResolvedValue(archive);
  downloadAuroHubGitHubSkillArchiveMock.mockResolvedValue({
    ...archive,
    archivePath: "/tmp/github-agentreceipt.zip",
    integrity: "sha256-github-test",
    sha256Hex: "b".repeat(64),
  });
  reportAuroHubSkillInstallTelemetryMock.mockResolvedValue(undefined);
  archiveCleanupMock.mockResolvedValue(undefined);
  searchAuroHubSkillsMock.mockResolvedValue([]);
  withExtractedArchiveRootMock.mockImplementation(async (params) => {
    expect(params.rootMarkers).toEqual(["SKILL.md", "skill.md", "skills.md", "SKILL.MD"]);
    return await params.onExtracted("/tmp/extracted-skill");
  });
  mockDefaultPackageInstall(workspaceDir);
  evaluateSkillInstallPolicyMock.mockResolvedValue(undefined);
}
