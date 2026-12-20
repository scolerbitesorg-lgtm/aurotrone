import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { replaceFileAtomic } from "@aurotrone/fs-safe/atomic";
import { hasNonEmptyString, stableStringify } from "@aurotrone/normalization-core";
import { normalizeOptionalString as normalizeOptionalStringValue } from "@aurotrone/normalization-core/string-coerce";
import {
  getAgentWorkspaceAccess,
  WorkspaceAccessUnavailableError,
} from "../../agents/workspace-access.js";
import {
  AUROHUB_SKILLS_SH_REF_PREFIX,
  AUROHUB_SKILLS_SH_TRUST_STATE,
  type AuroHubSkillsShTrustState,
} from "../../infra/aurohub-skills.js";
import { sha256Hex } from "../../infra/crypto-digest.js";
import { formatErrorMessage, hasErrnoCode } from "../../infra/errors.js";
import { pathExists, statRegularFile } from "../../infra/fs-safe.js";
import {
  JsonFileReadError,
  readJson,
  readJsonIfExists,
  tryReadJson,
  writeJson,
} from "../../infra/json-files.js";
import {
  normalizeTrackedSkillSlug,
  resolveWorkspaceSkillInstallDir,
  validateRequestedSkillSlug,
} from "./install-paths.js";
import { digestAuroHubSkillTree } from "./skill-tree-digest.js";
import type {
  WorkspaceSkillLifecycle,
  AuroHubSkillDownloadedArtifactLock,
  AuroHubSkillFileLock,
  AuroHubSkillOrigin,
  AuroHubSkillLockEntry,
  AuroHubSkillsLockfile,
  AuroHubSkillRef,
} from "./workspace-types.js";

export type {
  AuroHubSkillDownloadedArtifactLock,
  AuroHubSkillFileLock,
  AuroHubSkillVerificationLock,
  AuroHubSkillsLockfile,
  AuroHubSkillRef,
} from "./workspace-types.js";

export { normalizeOptionalStringValue };

export const AUROHUB_SKILL_ARCHIVE_ROOT_MARKERS = [
  "SKILL.md",
  "skill.md",
  "skills.md",
  "SKILL.MD",
] as const;

const DOT_DIR = ".aurohub";
const AUROHUB_OWNER_HANDLE_PATTERN = /^[a-z0-9](?:[a-z0-9._-]{0,38}[a-z0-9])?$/;
const GITHUB_OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const GITHUB_REPO_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;

export type AuroHubSkillsLockfileStatusRead =
  | { kind: "found"; lock: AuroHubSkillsLockfile; path: string }
  | { kind: "missing" }
  | { kind: "malformed"; path: string; error: string };

type StrictOriginReadResult =
  | { kind: "found"; origin: AuroHubSkillOrigin; path: string }
  | { kind: "missing" }
  | { kind: "malformed"; path: string; error: string };

function normalizeAuroHubOwnerHandle(raw: string): string {
  const ownerHandle = raw.trim().toLowerCase();
  if (!AUROHUB_OWNER_HANDLE_PATTERN.test(ownerHandle)) {
    throw new Error(`Invalid AuroHub owner handle: ${raw}`);
  }
  return ownerHandle;
}

export function parseRequestedAuroHubSkillRef(raw: string): AuroHubSkillRef {
  const value = raw.trim();
  if (value.startsWith("skills-sh/")) {
    throw new Error(`Invalid skills.sh skill reference: ${raw}`);
  }
  if (value.startsWith(AUROHUB_SKILLS_SH_REF_PREFIX)) {
    const parts = value.slice(AUROHUB_SKILLS_SH_REF_PREFIX.length).split("/");
    if (parts.length !== 3) {
      throw new Error(`Invalid skills.sh skill reference: ${raw}`);
    }
    const [owner, repo, slug] = parts;
    if (
      !owner ||
      !repo ||
      !slug ||
      !GITHUB_OWNER_PATTERN.test(owner) ||
      !GITHUB_REPO_PATTERN.test(repo) ||
      repo === "." ||
      repo === ".."
    ) {
      throw new Error(`Invalid skills.sh skill reference: ${raw}`);
    }
    return {
      slug: validateRequestedSkillSlug(slug),
      requestedReference: value,
      trustState: AUROHUB_SKILLS_SH_TRUST_STATE,
    };
  }
  if (!value.startsWith("@")) {
    return { slug: validateRequestedSkillSlug(value) };
  }
  const parts = value.slice(1).split("/");
  if (parts.length !== 2) {
    throw new Error(`Invalid AuroHub skill reference: ${raw}`);
  }
  const [owner, slug] = parts;
  if (!owner || !slug) {
    throw new Error(`Invalid AuroHub skill reference: ${raw}`);
  }
  return {
    ownerHandle: normalizeAuroHubOwnerHandle(owner),
    slug: validateRequestedSkillSlug(slug),
  };
}

export function formatAuroHubSkillRef(ref: AuroHubSkillRef): string {
  return ref.ownerHandle ? `@${ref.ownerHandle}/${ref.slug}` : ref.slug;
}

export function describeAuroHubSkillRefMismatch(
  requested: AuroHubSkillRef,
  tracked: Pick<AuroHubSkillRef, "ownerHandle" | "requestedReference">,
): string | undefined {
  const { slug } = requested;
  if (requested.ownerHandle && tracked.ownerHandle !== requested.ownerHandle) {
    const trackedRef = formatAuroHubSkillRef({ slug, ownerHandle: tracked.ownerHandle });
    return `Skill "${slug}" is tracked as ${trackedRef}, not @${requested.ownerHandle}/${slug}.`;
  }
  if (requested.requestedReference && tracked.requestedReference !== requested.requestedReference) {
    return `Skill "${slug}" is not tracked from ${requested.requestedReference}.`;
  }
  return undefined;
}

export function normalizeStoredRegistry(registry: string): string {
  const trimmed = registry.trim();
  return trimmed.replace(/\/+$/, "") || trimmed;
}

export function normalizeGitHubCommitSegment(raw: unknown): string | undefined {
  const commit = normalizeOptionalStringValue(raw);
  return commit && /^[0-9a-f]{40}$/i.test(commit) ? commit : undefined;
}

export function normalizeDownloadedArtifactLock(
  raw: unknown,
): AuroHubSkillDownloadedArtifactLock | undefined {
  if (!raw || typeof raw !== "object") {
    return undefined;
  }
  const candidate = raw as Partial<AuroHubSkillDownloadedArtifactLock>;
  if (
    (candidate.kind === "archive" || candidate.kind === "auropack") &&
    hasNonEmptyString(candidate.sha256) &&
    hasNonEmptyString(candidate.integrity)
  ) {
    return { kind: candidate.kind, sha256: candidate.sha256, integrity: candidate.integrity };
  }
  return undefined;
}

export function normalizeSkillFileLock(raw: unknown): AuroHubSkillFileLock | undefined {
  if (!raw || typeof raw !== "object") {
    return undefined;
  }
  const candidate = raw as Partial<AuroHubSkillFileLock>;
  return hasNonEmptyString(candidate.path) && hasNonEmptyString(candidate.sha256)
    ? { path: candidate.path, sha256: candidate.sha256 }
    : undefined;
}

function normalizeAuroHubSkillOrigin(
  raw: Partial<AuroHubSkillOrigin> | null,
): AuroHubSkillOrigin | null {
  if (
    raw?.version !== 1 ||
    !hasNonEmptyString(raw.registry) ||
    !hasNonEmptyString(raw.slug) ||
    !hasNonEmptyString(raw.installedVersion) ||
    typeof raw.installedAt !== "number"
  ) {
    return null;
  }
  const sourceUrl = normalizeOptionalStringValue(raw.sourceUrl);
  const ownerHandleRaw = normalizeOptionalStringValue(raw.ownerHandle);
  let ownerHandle: string | undefined;
  if (ownerHandleRaw) {
    try {
      ownerHandle = normalizeAuroHubOwnerHandle(ownerHandleRaw);
    } catch {
      return null;
    }
  }
  const requestedReferenceRaw = normalizeOptionalStringValue(raw.requestedReference);
  let requestedReference: string | undefined;
  let trustState: AuroHubSkillsShTrustState | undefined;
  if (requestedReferenceRaw) {
    try {
      const parsed = parseRequestedAuroHubSkillRef(requestedReferenceRaw);
      if (!parsed.requestedReference || parsed.slug !== raw.slug) {
        return null;
      }
      requestedReference = parsed.requestedReference;
      const rawTrustState = normalizeOptionalStringValue(raw.trustState);
      if (rawTrustState !== AUROHUB_SKILLS_SH_TRUST_STATE) {
        return null;
      }
      trustState = AUROHUB_SKILLS_SH_TRUST_STATE;
    } catch {
      return null;
    }
  } else if (raw.trustState !== undefined) {
    return null;
  }
  const artifact = normalizeDownloadedArtifactLock(raw.artifact);
  const skillFile = normalizeSkillFileLock(raw.skillFile);
  const fileTreeSha256 = normalizeOptionalStringValue(raw.fileTreeSha256);
  return {
    version: 1,
    registry: normalizeStoredRegistry(raw.registry),
    slug: raw.slug,
    ...(ownerHandle ? { ownerHandle } : {}),
    ...(requestedReference ? { requestedReference } : {}),
    ...(trustState ? { trustState } : {}),
    installedVersion: raw.installedVersion,
    installedAt: raw.installedAt,
    ...(sourceUrl ? { sourceUrl } : {}),
    ...(artifact ? { artifact } : {}),
    ...(skillFile ? { skillFile } : {}),
    ...(fileTreeSha256 ? { fileTreeSha256 } : {}),
  };
}

function parseAuroHubSkillsLockfile(
  raw: Partial<AuroHubSkillsLockfile> | null,
): AuroHubSkillsLockfile {
  if (raw?.version !== 1 || !raw.skills || typeof raw.skills !== "object") {
    throw new Error("expected version 1 lockfile with skills");
  }
  return { version: 1, skills: raw.skills };
}

export async function readAuroHubSkillsLockfile(
  workspaceDir: Parameters<WorkspaceSkillLifecycle["readAuroHubSkillsLockfile"]>[0],
): Promise<AuroHubSkillsLockfile> {
  const candidate = path.join(workspaceDir, DOT_DIR, "lock.json");
  try {
    if (!(await statRegularFile(candidate).catch(() => undefined))?.missing) {
      return parseAuroHubSkillsLockfile(await readJson<Partial<AuroHubSkillsLockfile>>(candidate));
    }
  } catch (err) {
    if (!(err instanceof JsonFileReadError && hasErrnoCode(err.cause, "ENOENT"))) {
      throw new Error(
        `Malformed workspace AuroHub lockfile at ${candidate}: ${formatErrorMessage(err)}. Repair or restore it before retrying.`,
        { cause: err },
      );
    }
  }
  return { version: 1, skills: {} };
}

async function writeAuroHubTrackingJson(
  filePath: string,
  value: AuroHubSkillsLockfile | AuroHubSkillOrigin,
  assertCurrent?: () => void,
  onDestinationState?: () => void,
): Promise<void> {
  assertCurrent?.();
  await replaceFileAtomic({
    allowDrvfsRenameRecovery: true,
    filePath,
    content: `${JSON.stringify(value, null, 2)}\n`,
    mode: 0o600,
    dirMode: 0o777 & ~process.umask(),
    copyFallbackOnPermissionError: true,
    syncTempFile: true,
    syncParentDir: true,
    assertBeforeMutation: assertCurrent,
    onDestinationState,
  });
}

async function writeAuroHubSkillsLockfile(
  workspaceDir: string,
  lockfile: AuroHubSkillsLockfile,
  beforePersistentApply?: () => void,
): Promise<void> {
  const filePath = path.join(workspaceDir, DOT_DIR, "lock.json");
  if (beforePersistentApply) {
    await writeAuroHubTrackingJson(filePath, lockfile, beforePersistentApply);
    return;
  }
  await writeJson(filePath, lockfile, {
    trailingNewline: true,
  });
}

function readJsonIfExistsSync(
  candidate: string,
): { exists: false } | { exists: true; value: unknown } {
  try {
    return { exists: true, value: JSON.parse(fsSync.readFileSync(candidate, "utf8")) };
  } catch (err) {
    if (hasErrnoCode(err, "ENOENT")) {
      return { exists: false };
    }
    throw err;
  }
}

export function readAuroHubSkillsLockfileStatusSync(
  workspaceDir: string,
): AuroHubSkillsLockfileStatusRead {
  const candidate = path.join(workspaceDir, DOT_DIR, "lock.json");
  try {
    const read = readJsonIfExistsSync(candidate);
    if (read.exists) {
      return {
        kind: "found",
        path: candidate,
        lock: parseAuroHubSkillsLockfile(read.value as Partial<AuroHubSkillsLockfile>),
      };
    }
  } catch (err) {
    return { kind: "malformed", path: candidate, error: formatErrorMessage(err) };
  }
  return { kind: "missing" };
}

function originResult(
  raw: Partial<AuroHubSkillOrigin> | null,
  candidate: string,
): StrictOriginReadResult {
  const origin = normalizeAuroHubSkillOrigin(raw);
  return origin
    ? { kind: "found", origin, path: candidate }
    : {
        kind: "malformed",
        path: candidate,
        error: "expected version 1 origin with registry, slug, installedVersion, and installedAt",
      };
}

export async function readAuroHubSkillOrigin(skillDir: string): Promise<AuroHubSkillOrigin | null> {
  try {
    return normalizeAuroHubSkillOrigin(
      await tryReadJson<Partial<AuroHubSkillOrigin>>(path.join(skillDir, DOT_DIR, "origin.json")),
    );
  } catch {
    return null;
  }
}

export function readAuroHubSkillOriginStatusSync(skillDir: string): StrictOriginReadResult {
  const candidate = path.join(skillDir, DOT_DIR, "origin.json");
  try {
    const read = readJsonIfExistsSync(candidate);
    if (read.exists) {
      return originResult(read.value as Partial<AuroHubSkillOrigin>, candidate);
    }
  } catch (err) {
    return { kind: "malformed", path: candidate, error: formatErrorMessage(err) };
  }
  return { kind: "missing" };
}

export async function readAuroHubSkillOriginStrict(
  skillDir: string,
): Promise<StrictOriginReadResult> {
  const candidate = path.join(skillDir, DOT_DIR, "origin.json");
  try {
    const raw = await readJsonIfExists<Partial<AuroHubSkillOrigin>>(candidate);
    if (raw) {
      return originResult(raw, candidate);
    }
  } catch (err) {
    return { kind: "malformed", path: candidate, error: formatErrorMessage(err) };
  }
  return { kind: "missing" };
}

async function writeAuroHubSkillOrigin(
  skillDir: string,
  origin: AuroHubSkillOrigin,
  beforePersistentApply?: () => void,
): Promise<void> {
  const filePath = path.join(skillDir, DOT_DIR, "origin.json");
  if (beforePersistentApply) {
    await writeAuroHubTrackingJson(filePath, origin, beforePersistentApply);
    return;
  }
  await writeJson(filePath, origin, { trailingNewline: true });
}

async function readInstalledSkillFileLock(
  skillDir: string,
): Promise<AuroHubSkillFileLock | undefined> {
  for (const marker of AUROHUB_SKILL_ARCHIVE_ROOT_MARKERS) {
    try {
      return { path: marker, sha256: sha256Hex(await fs.readFile(path.join(skillDir, marker))) };
    } catch {
      continue;
    }
  }
  return undefined;
}

export function auroHubSkillLockEntry(
  origin: AuroHubSkillOrigin,
  verification?: AuroHubSkillLockEntry["verification"],
): AuroHubSkillLockEntry {
  return {
    version: origin.installedVersion,
    registry: origin.registry,
    installedAt: origin.installedAt,
    ...(origin.ownerHandle ? { ownerHandle: origin.ownerHandle } : {}),
    ...(origin.requestedReference ? { requestedReference: origin.requestedReference } : {}),
    ...(origin.trustState ? { trustState: origin.trustState } : {}),
    ...(origin.sourceUrl ? { sourceUrl: origin.sourceUrl } : {}),
    ...(origin.artifact ? { artifact: origin.artifact } : {}),
    ...(origin.skillFile ? { skillFile: origin.skillFile } : {}),
    ...(origin.fileTreeSha256 ? { fileTreeSha256: origin.fileTreeSha256 } : {}),
    ...(verification ? { verification } : {}),
  };
}

export async function recordAuroHubSkillInstall(
  params: Parameters<WorkspaceSkillLifecycle["recordAuroHubSkillInstall"]>[0],
): Promise<void> {
  const { origin, verification } = params;
  await writeAuroHubSkillOrigin(params.skillDir, origin, params.beforePersistentApply);
  const lock = await readAuroHubSkillsLockfile(params.workspaceDir);
  lock.skills[origin.slug] = auroHubSkillLockEntry(origin, verification);
  await writeAuroHubSkillsLockfile(params.workspaceDir, lock, params.beforePersistentApply);
}

export async function replaceAuroHubSkillLockEntryExpected(params: {
  workspaceDir: string;
  slug: string;
  expected: AuroHubSkillLockEntry;
  replacement: AuroHubSkillLockEntry;
  assertCurrent?: () => void;
}): Promise<void> {
  const current = readAuroHubSkillsLockfileStatusSync(params.workspaceDir);
  if (
    current.kind !== "found" ||
    stableStringify(current.lock.skills[params.slug]) !== stableStringify(params.expected)
  ) {
    throw new Error(`Skill ${JSON.stringify(params.slug)} tracking changed during rollback.`);
  }
  const next: AuroHubSkillsLockfile = {
    ...current.lock,
    skills: { ...current.lock.skills, [params.slug]: params.replacement },
  };
  let destinationMutated = false;
  const assertBeforeMutation = () => {
    params.assertCurrent?.();
    if (destinationMutated) {
      return;
    }
    const latest = readAuroHubSkillsLockfileStatusSync(params.workspaceDir);
    if (latest.kind !== "found" || stableStringify(latest.lock) !== stableStringify(current.lock)) {
      throw new Error(`Skill ${JSON.stringify(params.slug)} tracking changed during rollback.`);
    }
  };
  await writeAuroHubTrackingJson(
    path.join(params.workspaceDir, DOT_DIR, "lock.json"),
    next,
    assertBeforeMutation,
    () => {
      destinationMutated = true;
    },
  );
}

export function resolveWorkspaceAuroHubSkills(workspaceDir: string) {
  const access = getAgentWorkspaceAccess(workspaceDir, "loadSkills");
  if (access && !access.auroHubSkills) {
    throw new WorkspaceAccessUnavailableError("Remote workspace AuroHub tracking is unavailable");
  }
  return access?.auroHubSkills;
}

export async function readTrackedAuroHubSkillSlugs(workspaceDir: string): Promise<string[]> {
  const tracking = resolveWorkspaceAuroHubSkills(workspaceDir);
  const lock = await (tracking?.readAuroHubSkillsLockfile ?? readAuroHubSkillsLockfile)(
    workspaceDir,
  );
  return Object.keys(lock.skills).toSorted();
}

export async function untrackAuroHubSkill(
  workspaceDir: string,
  slug: string,
  beforePersistentApply?: () => void,
  beforeRollback = beforePersistentApply,
  authorizeMutation?: (phase: "apply" | "rollback") => Promise<void>,
): Promise<() => Promise<void>> {
  const trackedSlug = normalizeTrackedSkillSlug(slug);
  if (authorizeMutation) {
    await authorizeMutation("apply");
  }
  const lock = await readAuroHubSkillsLockfile(workspaceDir);
  const previous = lock.skills[trackedSlug];
  if (!previous) {
    return async () => undefined;
  }
  const writeLock = (value: AuroHubSkillsLockfile, assertCurrent = beforePersistentApply) =>
    writeAuroHubTrackingJson(path.join(workspaceDir, DOT_DIR, "lock.json"), value, assertCurrent);
  delete lock.skills[trackedSlug];
  await writeLock(lock);
  return async () => {
    if (authorizeMutation) {
      await authorizeMutation("rollback");
    }
    const current = await readAuroHubSkillsLockfile(workspaceDir);
    if (current.skills[trackedSlug]) {
      throw new Error(`Skill ${JSON.stringify(trackedSlug)} was retracked during rollback.`);
    }
    current.skills[trackedSlug] = previous;
    await writeLock(current, beforeRollback);
  };
}

export async function assertAuroHubSkillInstallState(
  params: Parameters<WorkspaceSkillLifecycle["assertAuroHubSkillInstallState"]>[0],
): Promise<void> {
  const targetDir = resolveWorkspaceSkillInstallDir(params.workspaceDir, params.slug);
  if (!params.force && (await pathExists(targetDir))) {
    throw new Error(`Skill already exists at ${targetDir}. Re-run with force/update.`);
  }
  await readAuroHubSkillsLockfile(params.workspaceDir);
}

export async function readInstalledAuroHubSkillFiles(
  params: Parameters<WorkspaceSkillLifecycle["readInstalledAuroHubSkillFiles"]>[0],
): Promise<{ fileTreeSha256: string; skillFile?: AuroHubSkillFileLock }> {
  const fileTreeSha256 = await digestAuroHubSkillTree(params.skillDir);
  const skillFile = await readInstalledSkillFileLock(params.skillDir);
  return { fileTreeSha256, ...(skillFile ? { skillFile } : {}) };
}
