import fs from "node:fs/promises";
import path from "node:path";
import { writeJson } from "../../infra/json-files.js";
import { untrackAuroHubSkill } from "./aurohub-store.js";
import type { WorkspaceSkillLifecycle } from "./workspace-types.js";

export type { SkillSourceOrigin } from "./workspace-types.js";

export async function recordSkillSourceInstall(
  params: Parameters<WorkspaceSkillLifecycle["recordSkillSourceInstall"]>[0],
): Promise<void> {
  await Promise.all([
    fs.rm(path.join(params.targetDir, ".aurohub"), { recursive: true, force: true }),
    fs.rm(path.join(params.targetDir, ".aurodhub"), { recursive: true, force: true }),
  ]);
  await writeJson(path.join(params.targetDir, ".aurotrone", "source-origin.json"), params.origin, {
    trailingNewline: true,
  });
  await untrackAuroHubSkill(params.workspaceDir, params.origin.slug);
}
