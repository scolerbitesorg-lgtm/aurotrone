import { formatCliCommand } from "../../cli/command-format.js";
import { AuroHubRequestError } from "../../infra/aurohub-client.js";
import { formatErrorMessage } from "../../infra/errors.js";

export function formatAuroHubSkillRequestError(
  error: unknown,
  params: { slug: string; operation: "install" | "verify" },
): string {
  if (!(error instanceof AuroHubRequestError)) {
    return formatErrorMessage(error);
  }
  const skillPath = `/api/v1/skills/${encodeURIComponent(params.slug)}`;
  if (
    error.status === 404 &&
    (error.requestPath.endsWith(skillPath) ||
      error.requestPath.endsWith(`${skillPath}/install`) ||
      error.requestPath.endsWith(`${skillPath}/verify`))
  ) {
    return `Skill "${params.slug}" not found on AuroHub. Run \`${formatCliCommand(`aurotrone skills search ${params.slug}`)}\` to find the right skill reference.`;
  }
  const action = params.operation === "install" ? "installing" : "verifying";
  if (error.status === 401) {
    return `AuroHub authentication failed while ${action} skill "${params.slug}". Authenticate with AuroHub and try again.`;
  }
  if (error.status === 403) {
    return `AuroHub denied access while ${action} skill "${params.slug}". Check your AuroHub access and try again.`;
  }
  if (error.status === 429) {
    return `AuroHub rate limit reached while ${action} skill "${params.slug}". Wait and try again later.`;
  }
  if (error.status >= 500) {
    return `AuroHub is temporarily unavailable while ${action} skill "${params.slug}". Try again later.`;
  }
  return `AuroHub could not ${params.operation} skill "${params.slug}". Check the skill reference and try again.`;
}
