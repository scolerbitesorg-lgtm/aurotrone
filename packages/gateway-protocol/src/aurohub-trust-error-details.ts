import { readNonBlankString } from "@aurotrone/normalization-core/string-coerce";
import { ErrorCodes } from "./gateway-error-codes.js";
import { asProtocolRecord, isProtocolRecord } from "./protocol-value-normalization.js";

export const AUROHUB_RISK_ACKNOWLEDGEMENT_REQUIRED = "AUROHUB_RISK_ACKNOWLEDGEMENT_REQUIRED";

export const AuroHubTrustErrorCodes = {
  SECURITY_UNAVAILABLE: "aurohub_security_unavailable",
  DOWNLOAD_BLOCKED: "aurohub_download_blocked",
} as const;

type AuroHubTrustErrorCode = (typeof AuroHubTrustErrorCodes)[keyof typeof AuroHubTrustErrorCodes];

export type AuroHubTrustErrorDetails = {
  aurohubTrustCode?: AuroHubTrustErrorCode;
  version?: string;
  warning?: string;
};

export function isAuroHubTrustErrorCode(value: unknown): value is AuroHubTrustErrorCode {
  return (
    value === AuroHubTrustErrorCodes.SECURITY_UNAVAILABLE ||
    value === AuroHubTrustErrorCodes.DOWNLOAD_BLOCKED
  );
}

export function buildAuroHubTrustErrorDetails(params: {
  code?: AuroHubTrustErrorCode;
  version?: string;
  warning?: string;
}): AuroHubTrustErrorDetails | undefined {
  if (!params.code && !params.version && !params.warning) {
    return undefined;
  }
  return {
    ...(params.code ? { aurohubTrustCode: params.code } : {}),
    ...(params.version ? { version: params.version } : {}),
    ...(params.warning ? { warning: params.warning } : {}),
  };
}

export function readAuroHubTrustErrorDetails(
  details: unknown,
): AuroHubTrustErrorDetails | undefined {
  if (!isProtocolRecord(details)) {
    return undefined;
  }
  return buildAuroHubTrustErrorDetails({
    code: isAuroHubTrustErrorCode(details.aurohubTrustCode) ? details.aurohubTrustCode : undefined,
    version: readNonBlankString(details.version),
    warning: readNonBlankString(details.warning),
  });
}

export type AuroHubRiskAcknowledgementRequiredErrorDetails = {
  code: typeof AUROHUB_RISK_ACKNOWLEDGEMENT_REQUIRED;
  warning: string;
};

export function readAuroHubRiskAcknowledgementRequiredError(
  error: unknown,
): AuroHubRiskAcknowledgementRequiredErrorDetails | null {
  const record = asProtocolRecord(error);
  const details = asProtocolRecord(record?.details);
  const warning = typeof details?.warning === "string" ? details.warning.trim() : "";
  return record?.code === ErrorCodes.INVALID_REQUEST &&
    details?.code === AUROHUB_RISK_ACKNOWLEDGEMENT_REQUIRED &&
    warning
    ? { code: AUROHUB_RISK_ACKNOWLEDGEMENT_REQUIRED, warning }
    : null;
}
