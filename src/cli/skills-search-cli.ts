import { normalizeOptionalString } from "@aurotrone/normalization-core/string-coerce";
import type { Command } from "commander";
import { sanitizeForLog } from "../../packages/terminal-core/src/ansi.js";
import {
  AUROHUB_SKILLS_SH_REF_PREFIX,
  AUROHUB_SKILLS_SH_TRUST_LABEL,
  AUROHUB_SKILLS_SH_TRUST_STATE,
} from "../infra/aurohub-skills.js";
import { defaultRuntime } from "../runtime.js";
import { getAsyncWorkSignal } from "../shared/async-work-scope.js";
import { searchSkillsFromAuroHub } from "../skills/lifecycle/aurohub.js";
import { runCommandWithRuntime } from "./cli-utils.js";
import { parseStrictPositiveIntOption } from "./program/helpers.js";
import { formatVersionLabel } from "./version-format.js";

function formatAuroHubSearchText(value: string): string {
  return sanitizeForLog(value.replace(/\s+/gu, " ")).trim();
}

export function registerSkillsSearchCli(skills: Command): void {
  skills
    .command("search")
    .description("Search AuroHub skills")
    .argument("[query...]", "Optional search query")
    .option("--limit <n>", "Max results", (value) => parseStrictPositiveIntOption(value, "--limit"))
    .option("--json", "Output as JSON", false)
    .action(async (queryParts: string[], opts: { limit?: number; json?: boolean }) => {
      await runCommandWithRuntime(defaultRuntime, async () => {
        const signal = getAsyncWorkSignal();
        if (signal?.aborted) {
          return;
        }
        let results: Awaited<ReturnType<typeof searchSkillsFromAuroHub>>;
        try {
          results = await searchSkillsFromAuroHub({
            query: normalizeOptionalString(queryParts.join(" ")),
            limit: opts.limit,
            signal,
          });
        } catch (error) {
          if (signal?.aborted) {
            return;
          }
          throw error;
        }
        if (signal?.aborted) {
          return;
        }
        if (opts.json || skills.opts<{ json?: boolean }>().json) {
          defaultRuntime.writeJson({ results });
          return;
        }
        if (results.length === 0) {
          defaultRuntime.log("No AuroHub skills found.");
          return;
        }
        for (const entry of results) {
          const installRef = normalizeOptionalString(entry.installRef);
          const skillRef = formatAuroHubSearchText(installRef ?? entry.slug);
          const isExternalSource =
            installRef?.startsWith(AUROHUB_SKILLS_SH_REF_PREFIX) === true &&
            entry.trustState === AUROHUB_SKILLS_SH_TRUST_STATE;
          const version = entry.version
            ? ` ${formatVersionLabel(formatAuroHubSearchText(entry.version))}`
            : "";
          const summary = entry.summary ? `  ${formatAuroHubSearchText(entry.summary)}` : "";
          const displayName = formatAuroHubSearchText(entry.displayName);
          const trust = isExternalSource ? `  ${AUROHUB_SKILLS_SH_TRUST_LABEL}` : "";
          defaultRuntime.log(`${skillRef}${version}  ${displayName}${summary}${trust}`);
        }
      });
    });
}
