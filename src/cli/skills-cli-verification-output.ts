import {
  AUROHUB_SKILLS_SH_TRUST_LABEL,
  type AuroHubSkillVerificationResponse,
} from "../infra/aurohub-skills.js";
import {
  readVerifiedAuroHubSkillSourceUrl,
  type resolveAuroHubSkillVerificationTarget,
} from "../skills/lifecycle/aurohub.js";

export function buildSkillVerificationOutput(
  result: AuroHubSkillVerificationResponse,
  target: Extract<Awaited<ReturnType<typeof resolveAuroHubSkillVerificationTarget>>, { ok: true }>,
): Record<string, unknown> {
  const verifiedSourceUrl = readVerifiedAuroHubSkillSourceUrl(result.provenance);
  return {
    ...result,
    aurotrone: {
      resolution: {
        source: target.resolution.source,
        selector: target.resolution.selector,
        registry: target.resolution.registry,
        installedVersion: target.resolution.installedVersion,
        ...(target.requestedReference ? { reference: target.requestedReference } : {}),
      },
      ...(target.trustState
        ? {
            trust: {
              state: target.trustState,
              label: AUROHUB_SKILLS_SH_TRUST_LABEL,
            },
          }
        : {}),
      ...(verifiedSourceUrl ? { verifiedSourceUrl } : {}),
    },
  };
}
