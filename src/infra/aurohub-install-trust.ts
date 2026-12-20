import { normalizeOptionalString } from "@aurotrone/normalization-core/string-coerce";
import { stripAnsi, visibleWidth } from "../../packages/terminal-core/src/ansi.js";
import { terminalText } from "../../packages/terminal-core/src/safe-text.js";
import { theme } from "../../packages/terminal-core/src/theme.js";
import { resolveAuroHubBaseUrl } from "./aurohub-client.js";
import { encodeAuroHubPackagePath, formatAuroHubReleaseLabel } from "./aurohub-display.js";
import { normalizeAuroHubSha256Hex } from "./aurohub-integrity.js";
import {
  fetchAuroHubPackageSecurity,
  type AuroHubPackageSecurityResponse,
  type AuroHubPackageSecurityTrust,
} from "./aurohub-packages.js";
import { fetchExactAuroHubSkillSecurityVerdicts } from "./aurohub-skill-security.js";
import type { AuroHubSkillSecurityVerdictItem } from "./aurohub-skills.js";
import { formatErrorMessage } from "./errors.js";

export const AUROHUB_TRUST_ERROR_CODE = {
  AUROHUB_SECURITY_UNAVAILABLE: "aurohub_security_unavailable",
  AUROHUB_DOWNLOAD_BLOCKED: "aurohub_download_blocked",
} as const;

export type AuroHubTrustErrorCode =
  (typeof AUROHUB_TRUST_ERROR_CODE)[keyof typeof AUROHUB_TRUST_ERROR_CODE];

type AuroHubTrustInstallRecordFields = {
  aurohubTrustDisposition: "clean" | "review-recommended" | "review-required" | "blocked";
  aurohubTrustScanStatus?: string;
  aurohubTrustModerationState?: string;
  aurohubTrustReasons?: string[];
  aurohubTrustPending?: true;
  aurohubTrustStale?: true;
  aurohubTrustCheckedAt: string;
};

type AuroHubTrustAcceptedResult = {
  ok: true;
  trustInstallRecordFields: AuroHubTrustInstallRecordFields;
  warning?: string;
};

type AuroHubTrustFailure = {
  ok: false;
  error: string;
  code?: AuroHubTrustErrorCode;
  warning?: string;
  version?: string;
};

type AuroHubInstallLogger = {
  info?: (message: string) => void;
  warn?: (message: string) => void;
  terminalLinks?: boolean;
};

type AuroHubTrustSubject =
  | { kind: "plugin"; packageName: string }
  | { kind: "template"; packageName: string }
  | { kind: "skill"; packageName: string; workspaceDir: string; ownerHandle?: string };

type AuroHubFetchedSubjectSecurity = {
  security: AuroHubPackageSecurityResponse;
  links?: {
    subject?: string;
    security?: string;
  };
};

type AuroHubExpectedTemplateArtifact = {
  sha256: string;
  npmIntegrity: string;
  npmShasum?: string;
};

const AUROHUB_BLOCKING_MODERATION_STATES = new Set(["blocked", "quarantined", "revoked"]);
const AUROHUB_SAFE_MODERATION_STATES = new Set(["", "approved"]);
const AUROHUB_SAFE_SECURITY_VERDICTS = new Set(["clean", "benign"]);
const AUROHUB_BLOCKING_SECURITY_VERDICTS = new Set(["malicious", "blocked"]);
const AUROHUB_NON_RISK_SCAN_STATUSES = new Set(["pending", "scan_pending", "stale", "stale_scan"]);
const AUROHUB_NON_RISK_REASONS = new Set([
  "pending",
  "pending_scan",
  "scan:pending",
  "scan_pending",
  "stale",
  "scan:stale",
  "stale_scan",
]);

function normalizeAuroHubTrustToken(value: string | null | undefined): string {
  return normalizeOptionalString(value)?.toLowerCase() ?? "";
}

type AuroHubTrustDisposition = AuroHubTrustInstallRecordFields["aurohubTrustDisposition"];

function hasAuroHubRiskReasons(trust: AuroHubPackageSecurityTrust): boolean {
  const scanStatus = normalizeAuroHubTrustToken(trust.scanStatus);
  const pendingOrStale = trust.pending || trust.stale;
  const moderationState = normalizeAuroHubTrustToken(trust.moderationState);
  return (
    trust.blockedFromDownload ||
    (scanStatus !== "clean" &&
      !(pendingOrStale && AUROHUB_NON_RISK_SCAN_STATUSES.has(scanStatus))) ||
    !AUROHUB_SAFE_MODERATION_STATES.has(moderationState) ||
    trust.reasons.some((reason) => {
      const normalized = normalizeAuroHubTrustToken(reason);
      return Boolean(normalized) && !(pendingOrStale && AUROHUB_NON_RISK_REASONS.has(normalized));
    })
  );
}

function isBlockingAuroHubTrust(trust: AuroHubPackageSecurityTrust): boolean {
  if (trust.blockedFromDownload) {
    return true;
  }
  if (normalizeAuroHubTrustToken(trust.scanStatus) === "malicious") {
    return true;
  }
  if (AUROHUB_BLOCKING_MODERATION_STATES.has(normalizeAuroHubTrustToken(trust.moderationState))) {
    return true;
  }
  return trust.reasons.some((reason) => {
    const normalized = normalizeAuroHubTrustToken(reason);
    return normalized === "scan:malicious" || normalized === "static:malicious";
  });
}

export function assessAuroHubTrust(
  security: AuroHubPackageSecurityResponse,
): AuroHubTrustDisposition {
  const trust = security.trust;
  const verdict = normalizeAuroHubTrustToken(security.verdict);
  if (isBlockingAuroHubTrust(trust) || AUROHUB_BLOCKING_SECURITY_VERDICTS.has(verdict)) {
    return "blocked";
  }
  if (!AUROHUB_SAFE_SECURITY_VERDICTS.has(verdict)) {
    return "review-required";
  }
  const hasRiskReasons = hasAuroHubRiskReasons(trust);
  if (!hasRiskReasons && !trust.pending && !trust.stale) {
    return "clean";
  }
  return hasRiskReasons ? "review-required" : "review-recommended";
}

function resolveAuroHubSubjectUrl(params: {
  baseUrl?: string;
  subject: AuroHubTrustSubject;
}): string {
  if (params.subject.kind === "skill" && params.subject.ownerHandle) {
    return `${resolveAuroHubBaseUrl(params.baseUrl)}/${encodeURIComponent(params.subject.ownerHandle)}/skills/${encodeURIComponent(params.subject.packageName)}`;
  }
  const pathRoot =
    params.subject.kind === "skill"
      ? "skills"
      : params.subject.kind === "template"
        ? "templates"
        : "plugins";
  return `${resolveAuroHubBaseUrl(params.baseUrl)}/${pathRoot}/${encodeAuroHubPackagePath(params.subject.packageName)}`;
}

function wrapAuroHubAuditLine(value: string, width: number): string[] {
  if (visibleWidth(value) <= width) {
    return [value];
  }
  const words = value.split(/\s+/u).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (line && visibleWidth(next) > width) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  return line ? [...lines, line] : lines;
}

function renderAuroHubAuditBox(lines: string[]): string {
  const columns = Math.max(72, Math.min(process.stdout.columns ?? 88, 104));
  const innerWidth = Math.max(54, Math.min(columns - 4, 88));
  const title = "─ AuroHub Security Audit ";
  const borderWidth = innerWidth + 2;
  const top = `╭${title}${"─".repeat(Math.max(0, borderWidth - visibleWidth(title)))}╮`;
  const body = lines.flatMap((line) => {
    if (!line) {
      return [`│ ${" ".repeat(innerWidth)} │`];
    }
    return wrapAuroHubAuditLine(line, innerWidth).map(
      (wrapped) => `│ ${wrapped}${" ".repeat(Math.max(0, innerWidth - visibleWidth(wrapped)))} │`,
    );
  });
  return [top, ...body, `╰${"─".repeat(borderWidth)}╯`].join("\n");
}

function formatAuroHubSubjectPackageName(subject: AuroHubTrustSubject): string {
  return subject.kind === "skill" && subject.ownerHandle
    ? `@${subject.ownerHandle}/${subject.packageName}`
    : subject.packageName;
}

function formatAuroHubSubjectReleaseLabel(subject: AuroHubTrustSubject, version: string): string {
  return formatAuroHubReleaseLabel(formatAuroHubSubjectPackageName(subject), version);
}

function readSkillVerdictSecurityStatus(item: AuroHubSkillSecurityVerdictItem): string | undefined {
  if (!item.security || typeof item.security !== "object") {
    return undefined;
  }
  const security = item.security as { status?: unknown; rawStatus?: unknown };
  if (typeof security.status === "string") {
    return security.status;
  }
  return typeof security.rawStatus === "string" ? security.rawStatus : undefined;
}

function readSkillVerdictSecurityPassed(
  item: AuroHubSkillSecurityVerdictItem,
): boolean | undefined {
  if (!item.security || typeof item.security !== "object") {
    return undefined;
  }
  const passed = (item.security as { passed?: unknown }).passed;
  return typeof passed === "boolean" ? passed : undefined;
}

function hasUsablePassingSkillVerdictSecurity(item: AuroHubSkillSecurityVerdictItem): boolean {
  return (
    Boolean(readSkillVerdictSecurityStatus(item)) && readSkillVerdictSecurityPassed(item) === true
  );
}

function hasSkillVerdictSecurityError(item: AuroHubSkillSecurityVerdictItem): boolean {
  return Boolean(item.error?.code || item.error?.message || item.version === null);
}

function isSkillVerdictPendingReason(reason: string): boolean {
  const normalized = normalizeAuroHubTrustToken(reason);
  return normalized === "pending" || normalized === "pending_scan" || normalized === "scan_pending";
}

function isSkillVerdictStaleReason(reason: string): boolean {
  const normalized = normalizeAuroHubTrustToken(reason);
  return normalized === "stale" || normalized === "scan:stale" || normalized === "stale_scan";
}

function isSkillVerdictBlockingReason(reason: string): boolean {
  const normalized = normalizeAuroHubTrustToken(reason);
  return (
    normalized.includes("malicious") ||
    normalized.includes("malware") ||
    normalized.endsWith("_blocked") ||
    normalized.endsWith(".blocked") ||
    normalized === "blocked"
  );
}

function mapSkillSecurityVerdictToPackageSecurity(params: {
  item: AuroHubSkillSecurityVerdictItem;
  packageName: string;
  ownerHandle?: string;
  version: string;
}): AuroHubPackageSecurityResponse {
  const responseSlug = normalizeOptionalString(params.item.slug ?? params.item.requestedSlug);
  if (responseSlug !== params.packageName) {
    throw new Error(
      terminalText`AuroHub skill trust check for "${formatAuroHubReleaseLabel(params.packageName, params.version)}" returned skill "${responseSlug ?? "unknown"}".`,
    );
  }
  const responsePublisher = normalizeOptionalString(params.item.publisherHandle);
  if (params.ownerHandle && responsePublisher !== params.ownerHandle) {
    throw new Error(
      terminalText`AuroHub skill trust check for "${formatAuroHubReleaseLabel(params.packageName, params.version)}" returned publisher "${responsePublisher ?? "unknown"}", expected "${params.ownerHandle}".`,
    );
  }
  const responseVersion = normalizeOptionalString(params.item.version);
  if (responseVersion !== params.version) {
    const reason = params.item.error?.message ? `: ${params.item.error.message}` : "";
    throw new Error(
      terminalText`AuroHub skill trust check for "${formatAuroHubReleaseLabel(params.packageName, params.version)}" returned version "${responseVersion ?? "unknown"}"${reason}.`,
    );
  }
  if (hasSkillVerdictSecurityError(params.item)) {
    const reason = params.item.error?.message ? `: ${params.item.error.message}` : "";
    throw new Error(
      terminalText`AuroHub skill trust check for "${formatAuroHubReleaseLabel(params.packageName, params.version)}" did not return a usable security verdict${reason}.`,
    );
  }
  const decision = normalizeAuroHubTrustToken(params.item.decision);
  if (params.item.ok && decision === "pass" && !hasUsablePassingSkillVerdictSecurity(params.item)) {
    throw new Error(
      `AuroHub skill trust check for "${formatAuroHubReleaseLabel(params.packageName, params.version)}" did not return a usable security verdict.`,
    );
  }

  const securityStatus = normalizeAuroHubTrustToken(readSkillVerdictSecurityStatus(params.item));
  const securityPassed = readSkillVerdictSecurityPassed(params.item);
  const reasons = params.item.reasons
    .map((reason) => normalizeOptionalString(reason))
    .filter((reason): reason is string => Boolean(reason));
  const securityPassedAllowsInstall = securityPassed ?? true;
  const verdictPassed = params.item.ok && decision === "pass" && securityPassedAllowsInstall;
  const scanStatus = verdictPassed
    ? securityStatus || "clean"
    : securityStatus && securityStatus !== "clean"
      ? securityStatus
      : "suspicious";
  if (!verdictPassed && reasons.length === 0) {
    reasons.push(decision ? `decision:${decision}` : "decision:fail");
  }
  const hasBlockingReason = reasons.some(isSkillVerdictBlockingReason);
  const blocked = decision === "blocked" || securityStatus === "malicious" || hasBlockingReason;
  const displayName = normalizeOptionalString(params.item.displayName);
  const overview = params.item.overview;
  if (typeof overview !== "string" || !overview.trim()) {
    throw new Error(
      `AuroHub skill trust check for "${formatAuroHubReleaseLabel(params.packageName, params.version)}" did not return an audit overview.`,
    );
  }
  const securityAuditUrl = normalizeOptionalString(params.item.securityAuditUrl);
  if (!securityAuditUrl) {
    throw new Error(
      `AuroHub skill trust check for "${formatAuroHubReleaseLabel(params.packageName, params.version)}" did not return a security audit URL.`,
    );
  }
  return {
    package: {
      name: params.packageName,
      family: "skill",
      ...(displayName ? { displayName } : {}),
    },
    release: {
      version: params.version,
    },
    overview,
    verdict: blocked
      ? "blocked"
      : verdictPassed && securityStatus === "clean" && reasons.length === 0
        ? "benign"
        : "review",
    securityAuditUrl,
    trust: {
      scanStatus,
      moderationState: null,
      blockedFromDownload: blocked,
      reasons,
      pending: securityStatus === "pending" || reasons.some(isSkillVerdictPendingReason),
      stale: securityStatus === "stale" || reasons.some(isSkillVerdictStaleReason),
    },
  };
}

function resolveSkillSecurityLinks(
  item: AuroHubSkillSecurityVerdictItem,
): AuroHubFetchedSubjectSecurity["links"] {
  const subject = normalizeOptionalString(item.skillUrl);
  const security = normalizeOptionalString(item.securityAuditUrl);
  return {
    ...(subject ? { subject } : {}),
    ...(security ? { security } : {}),
  };
}

async function fetchAuroHubSubjectSecurity(params: {
  subject: AuroHubTrustSubject;
  version: string;
  baseUrl?: string;
  token?: string;
  timeoutMs?: number;
}): Promise<AuroHubFetchedSubjectSecurity> {
  if (params.subject.kind === "plugin" || params.subject.kind === "template") {
    const security = await fetchAuroHubPackageSecurity({
      name: params.subject.packageName,
      version: params.version,
      baseUrl: params.baseUrl,
      token: params.token,
      timeoutMs: params.timeoutMs,
    });
    return {
      security,
      links: { security: security.securityAuditUrl },
    };
  }
  const [item] = await fetchExactAuroHubSkillSecurityVerdicts({
    items: [
      {
        slug: params.subject.packageName,
        ...(params.subject.ownerHandle ? { ownerHandle: params.subject.ownerHandle } : {}),
        version: params.version,
      },
    ],
    baseUrl: params.baseUrl,
    token: params.token,
    timeoutMs: params.timeoutMs,
  });
  if (!item) {
    throw new Error(
      `AuroHub skill trust check for "${formatAuroHubReleaseLabel(params.subject.packageName, params.version)}" returned no verdict.`,
    );
  }
  return {
    security: mapSkillSecurityVerdictToPackageSecurity({
      item,
      packageName: params.subject.packageName,
      ...(params.subject.ownerHandle ? { ownerHandle: params.subject.ownerHandle } : {}),
      version: params.version,
    }),
    links: resolveSkillSecurityLinks(item),
  };
}

export async function checkAuroHubPackageTrust(params: {
  subject: AuroHubTrustSubject;
  version: string;
  expectedTemplateArtifact?: AuroHubExpectedTemplateArtifact;
  baseUrl?: string;
  token?: string;
  timeoutMs?: number;
  logger?: AuroHubInstallLogger;
  mode?: "install" | "update";
  confirmOnUpdate?: boolean;
  confirmInstall?: (warning?: string) => boolean | Promise<boolean>;
}): Promise<AuroHubTrustFailure | AuroHubTrustAcceptedResult> {
  let security: AuroHubPackageSecurityResponse;
  let warningLinks: AuroHubFetchedSubjectSecurity["links"];
  const packageLabel = formatAuroHubSubjectPackageName(params.subject);
  const releaseLabel = formatAuroHubSubjectReleaseLabel(params.subject, params.version);
  try {
    const fetchedSecurity = await fetchAuroHubSubjectSecurity({
      subject: params.subject,
      version: params.version,
      baseUrl: params.baseUrl,
      token: params.token,
      timeoutMs: params.timeoutMs,
    });
    const expectedFamily = params.subject.kind === "template" ? "template" : undefined;
    const expectedTemplateArtifact = expectedFamily ? params.expectedTemplateArtifact : undefined;
    const responsePackageName = normalizeOptionalString(fetchedSecurity.security.package?.name);
    if (responsePackageName !== params.subject.packageName) {
      return {
        ok: false,
        error: terminalText`AuroHub release trust check for "${formatAuroHubReleaseLabel(packageLabel, params.version)}" returned package "${responsePackageName ?? "unknown"}".`,
        code: AUROHUB_TRUST_ERROR_CODE.AUROHUB_SECURITY_UNAVAILABLE,
        version: params.version,
      };
    }
    if (expectedFamily && fetchedSecurity.security.package?.family !== expectedFamily) {
      return {
        ok: false,
        error: `AuroHub release trust check for "${formatAuroHubReleaseLabel(packageLabel, params.version)}" returned a different package family.`,
        code: AUROHUB_TRUST_ERROR_CODE.AUROHUB_SECURITY_UNAVAILABLE,
        version: params.version,
      };
    }
    const responseVersion = normalizeOptionalString(fetchedSecurity.security.release?.version);
    if (responseVersion !== params.version) {
      return {
        ok: false,
        error: terminalText`AuroHub release trust check for "${formatAuroHubReleaseLabel(packageLabel, params.version)}" returned version "${responseVersion ?? "unknown"}".`,
        code: AUROHUB_TRUST_ERROR_CODE.AUROHUB_SECURITY_UNAVAILABLE,
        version: params.version,
      };
    }
    if (expectedFamily === "template" && !expectedTemplateArtifact) {
      return {
        ok: false,
        error: `AuroHub release trust check for "${formatAuroHubReleaseLabel(packageLabel, params.version)}" has no selected artifact identity.`,
        code: AUROHUB_TRUST_ERROR_CODE.AUROHUB_SECURITY_UNAVAILABLE,
        version: params.version,
      };
    }
    if (expectedTemplateArtifact) {
      const release = fetchedSecurity.security.release;
      if (
        release?.artifactKind !== "npm-pack" ||
        normalizeAuroHubSha256Hex(release.artifactSha256 ?? "") !==
          expectedTemplateArtifact.sha256 ||
        release.npmIntegrity !== expectedTemplateArtifact.npmIntegrity ||
        (expectedTemplateArtifact.npmShasum !== undefined &&
          release.npmShasum !== expectedTemplateArtifact.npmShasum)
      ) {
        return {
          ok: false,
          error: `AuroHub release trust check for "${formatAuroHubReleaseLabel(packageLabel, params.version)}" returned a different artifact identity.`,
          code: AUROHUB_TRUST_ERROR_CODE.AUROHUB_SECURITY_UNAVAILABLE,
          version: params.version,
        };
      }
    }
    security = fetchedSecurity.security;
    warningLinks = fetchedSecurity.links;
  } catch (error) {
    return {
      ok: false,
      error: terminalText`AuroHub release trust check failed for "${releaseLabel}": ${formatErrorMessage(error)}`,
      code: AUROHUB_TRUST_ERROR_CODE.AUROHUB_SECURITY_UNAVAILABLE,
      version: params.version,
    };
  }

  const assessedDisposition = assessAuroHubTrust(security);
  const disposition =
    params.subject.kind === "template" && assessedDisposition === "review-recommended"
      ? "review-required"
      : assessedDisposition;
  const checkedAt = new Date().toISOString();

  const auditBaseUrl = params.baseUrl;
  const auditSubject = params.subject;
  const auditVersion = params.version;
  const overview = security.overview;
  const subjectUrl =
    (auditSubject.kind === "skill" && normalizeOptionalString(warningLinks?.subject)) ||
    resolveAuroHubSubjectUrl({ baseUrl: auditBaseUrl, subject: auditSubject });
  const securityAuditUrl =
    normalizeOptionalString(warningLinks?.security) ??
    `${subjectUrl}/security-audit?version=${encodeURIComponent(auditVersion)}`;
  const auditReleaseLabel = formatAuroHubSubjectReleaseLabel(auditSubject, auditVersion);
  const outcome =
    disposition === "blocked"
      ? theme.error("Blocked")
      : disposition === "clean"
        ? theme.success("Safe")
        : theme.warn("Review");
  const terminalAudit = renderAuroHubAuditBox([
    terminalText`${auditReleaseLabel}`,
    "",
    `Outcome: ${outcome}`,
    "",
    "Overview:",
    ...overview.split("\n").map((line) => terminalText`${line}`),
    "",
    terminalText`Details: ${securityAuditUrl}`,
  ]);
  const audit = stripAnsi(terminalAudit);
  if (disposition === "clean") {
    params.logger?.info?.(terminalAudit);
  } else {
    params.logger?.warn?.(terminalAudit);
  }
  if (disposition === "blocked") {
    const blockedVerb = params.mode === "update" ? "update" : "install";
    return {
      ok: false,
      error: `AuroHub blocked this release; ${blockedVerb} was not started.`,
      code: AUROHUB_TRUST_ERROR_CODE.AUROHUB_DOWNLOAD_BLOCKED,
      warning: audit,
      version: params.version,
    };
  }
  if (
    (params.mode !== "update" || params.confirmOnUpdate) &&
    params.confirmInstall &&
    !(await params.confirmInstall(disposition === "clean" ? undefined : audit))
  ) {
    return {
      ok: false,
      error: "Install cancelled.",
      warning: audit,
      version: params.version,
    };
  }
  const trust = security.trust;
  const scanStatus = normalizeAuroHubTrustToken(trust.scanStatus);
  const moderationState = normalizeAuroHubTrustToken(trust.moderationState);
  const reasons = trust.reasons
    .map((reason) => normalizeOptionalString(reason))
    .filter((reason): reason is string => Boolean(reason));
  return {
    ok: true,
    trustInstallRecordFields: {
      aurohubTrustDisposition: disposition,
      ...(scanStatus ? { aurohubTrustScanStatus: scanStatus } : {}),
      ...(moderationState ? { aurohubTrustModerationState: moderationState } : {}),
      ...(reasons.length > 0 ? { aurohubTrustReasons: reasons } : {}),
      ...(trust.pending ? { aurohubTrustPending: true } : {}),
      ...(trust.stale ? { aurohubTrustStale: true } : {}),
      aurohubTrustCheckedAt: checkedAt,
    },
    ...(disposition === "clean" ? {} : { warning: audit }),
  };
}
