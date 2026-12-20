import path from "node:path";
import { stableStringify } from "@aurotrone/normalization-core";
import type { PackageDirInstallTransaction } from "../../infra/install-package-dir.js";
import { resolveAuroHubSkillStatusLinkSync } from "./aurohub-status.js";
import {
  readAuroHubSkillsLockfile,
  replaceAuroHubSkillLockEntryExpected,
} from "./aurohub-store.js";
import { planAuroHubSkillUninstall } from "./aurohub-uninstall.js";
import type { AuroHubSkillLockEntry } from "./workspace-types.js";

export async function rollbackDeferredSkillInstall(params: {
  workspaceDir: string;
  slug: string;
  version: string;
  integrity: string;
  previous: AuroHubSkillLockEntry;
  installed?: AuroHubSkillLockEntry;
  transaction: PackageDirInstallTransaction;
  verifyInstalled: boolean;
  assertCurrent?: () => void;
}): Promise<void> {
  if (!params.assertCurrent) {
    throw new Error("Deferred skill rollback requires a live owner guard.");
  }
  params.assertCurrent();
  const current = (await readAuroHubSkillsLockfile(params.workspaceDir)).skills[params.slug];
  const hasInstalledEntry =
    params.installed && stableStringify(current) === stableStringify(params.installed);
  if (!hasInstalledEntry && stableStringify(current) !== stableStringify(params.previous)) {
    throw new Error(`Skill ${JSON.stringify(params.slug)} tracking changed during rollback.`);
  }
  if (params.verifyInstalled) {
    if (!hasInstalledEntry) {
      throw new Error(`Skill ${JSON.stringify(params.slug)} tracking changed during rollback.`);
    }
    const targetDir = path.join(params.workspaceDir, "skills", params.slug);
    const link = resolveAuroHubSkillStatusLinkSync({
      workspaceDir: params.workspaceDir,
      skillDir: targetDir,
      skillKey: params.slug,
    });
    const planned = await planAuroHubSkillUninstall({
      workspaceDir: params.workspaceDir,
      slug: params.slug,
      expectedVersion: params.version,
    });
    if (!link?.valid || link.artifact?.integrity !== params.integrity || !planned.ok) {
      throw new Error(`Skill ${JSON.stringify(params.slug)} changed after its Template upgrade.`);
    }
  }
  await params.transaction.rollback(params.assertCurrent);
  if (hasInstalledEntry && params.installed) {
    await replaceAuroHubSkillLockEntryExpected({
      workspaceDir: params.workspaceDir,
      slug: params.slug,
      expected: params.installed,
      replacement: params.previous,
      assertCurrent: params.assertCurrent,
    });
  }
}
