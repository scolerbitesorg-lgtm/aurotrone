import type { ArchiveLogger } from "../../infra/archive.js";
import type { AuroHubDownloadResult } from "../../infra/aurohub-artifacts.js";
import type {
  AuroHubSkillVerificationResponse,
  AuroHubSkillsShTrustState,
} from "../../infra/aurohub-skills.js";
import type { PackageDirInstallTransaction } from "../../infra/install-package-dir.js";
import type {
  PluginHookSkillArtifact,
  PluginHookSkillChangedEvent,
} from "../../plugins/hook-skill.types.js";
import type { SkillInstallSpec, SkillsInstallPreferences } from "../types.js";
import type { SkillInstallResult } from "./install-types.js";
import type { AuroHubSkillFileState } from "./skill-tree-digest.js";

export type SkillArchiveInstallResult =
  | { ok: true; targetDir: string; transaction?: PackageDirInstallTransaction }
  | {
      ok: false;
      error: string;
      failureKind: SkillArchiveInstallFailureKind;
      replacementBlocked?: string;
      recoveryIncomplete?: boolean;
    };

export type SkillArchiveInstallFailureKind = "invalid-request" | "unavailable";

export type SkillRootInstallFiles = {
  workspaceDir: string;
  slug: string;
  extractedRoot: string;
  mode: "install" | "update";
  timeoutMs?: number;
  logger?: ArchiveLogger;
  rootMarkers?: readonly string[];
  beforePersistentApply?: () => void;
  assertOwned?: () => void;
  expectedAuroHubState?: AuroHubSkillFileState | null;
  deferCommit?: boolean;
};

export type SkillRootApplyResult =
  | {
      ok: true;
      targetDir: string;
      mode: "install" | "update";
      before?: PluginHookSkillArtifact;
      after?: PluginHookSkillArtifact;
      transaction?: PackageDirInstallTransaction;
    }
  | Extract<SkillArchiveInstallResult, { ok: false }>;

export type AuroHubSkillDownloadedArtifactLock = {
  kind: AuroHubDownloadResult["artifact"];
  sha256: string;
  integrity: string;
};

export type AuroHubSkillFileLock = {
  path: string;
  sha256: string;
};

export type AuroHubSkillVerificationLock = {
  schema: AuroHubSkillVerificationResponse["schema"];
  ok: boolean;
  decision: AuroHubSkillVerificationResponse["decision"];
  reasons: string[];
  card?: unknown;
  artifact?: unknown;
  provenance?: unknown;
  security?: unknown;
  signature?: unknown;
};

export type AuroHubSkillLockEntry = Omit<
  AuroHubSkillOrigin,
  "version" | "slug" | "installedVersion" | "registry"
> & {
  version: string;
  registry?: string;
  verification?: AuroHubSkillVerificationLock;
};

export type AuroHubSkillOrigin = AuroHubSkillRef & {
  version: 1;
  registry: string;
  installedVersion: string;
  installedAt: number;
  sourceUrl?: string;
  artifact?: AuroHubSkillDownloadedArtifactLock;
  skillFile?: AuroHubSkillFileLock;
  fileTreeSha256?: string;
};

export type AuroHubSkillsLockfile = {
  version: 1;
  skills: Record<string, AuroHubSkillLockEntry>;
};

export type AuroHubSkillRef = {
  slug: string;
  ownerHandle?: string;
  requestedReference?: string;
  trustState?: AuroHubSkillsShTrustState;
};

export type AuroHubSkillVerificationSelector = "installed-version" | "version" | "tag" | "latest";

export type AuroHubSkillVerificationTargetResult =
  | (AuroHubSkillRef & {
      ok: true;
      baseUrl: string;
      version: string | undefined;
      tag: string | undefined;
      resolution: {
        source: "installed" | "registry";
        selector: AuroHubSkillVerificationSelector;
        registry: string;
        skillDir: string | undefined;
        installedVersion: string | undefined;
      };
    })
  | { ok: false; error: string };

export type AuroHubSkillInstallPreflightResult =
  | { ok: true; action: "install" | "reuse"; integrity: string; warning?: string }
  | { ok: false; code: string; error: string; integrity?: string; warning?: string };

export type TrackedUpdateTarget =
  | (AuroHubSkillRef & {
      ok: true;
      baseUrl?: string;
      previousVersion: string | null;
    })
  | { ok: false; slug: string; error: string };

export type AuroHubSkillUninstallPlan = AuroHubSkillFileState & {
  workspaceDir: string;
  requestedRef: string;
  version: string;
  installedAt: number;
  targetDir: string;
};

export type AuroHubSkillUninstallPlanResult =
  | { ok: true; plan: AuroHubSkillUninstallPlan }
  | {
      ok: false;
      code: "missing" | "ambiguous" | "modified";
      error: string;
    };

export type SkillSourceOrigin = {
  version: 1;
  source: "path" | "git";
  spec: string;
  slug: string;
  installedAt: number;
  git?: {
    url: string;
    ref?: string;
    commit?: string;
    resolvedAt: string;
  };
};

export type CommittedSkillChange = {
  action: PluginHookSkillChangedEvent["action"];
  source: PluginHookSkillChangedEvent["source"];
  pluginId?: string;
  workspaceDir: string;
  before?: PluginHookSkillArtifact;
  after?: PluginHookSkillArtifact;
  logger?: { warn?: (message: string) => void };
};

export type WorkspaceSkillLifecycle = {
  installSkillDependencies: (params: {
    skillKey: string;
    spec: SkillInstallSpec;
    preferences: SkillsInstallPreferences;
    timeoutMs: number;
  }) => Promise<SkillInstallResult>;
  applyExtractedSkillRoot: (
    params: SkillRootInstallFiles & {
      changes?: {
        source: PluginHookSkillChangedEvent["source"];
        sourceVersion?: string;
      };
      beforeInstall?: (
        mode: "install" | "update",
      ) => Promise<{ error: string; failureKind: SkillArchiveInstallFailureKind } | undefined>;
    },
  ) => Promise<SkillRootApplyResult>;
  recordSkillSourceInstall: (params: {
    workspaceDir: string;
    targetDir: string;
    origin: SkillSourceOrigin;
  }) => Promise<void>;
  resolveAuroHubSkillVerificationTarget: (params: {
    workspaceDir: string;
    slug: string;
    version?: string;
    tag?: string;
    baseUrl?: string;
  }) => Promise<AuroHubSkillVerificationTargetResult>;
  preflightSkillOwnerState: (params: {
    workspaceDir: string;
    requested: AuroHubSkillRef;
    requestedLabel: string;
    version: string;
    integrity: string;
  }) => Promise<AuroHubSkillInstallPreflightResult>;
  resolveRequestedUpdateSlug: (params: {
    workspaceDir: string;
    requestedSlug: string;
    lock: AuroHubSkillsLockfile;
  }) => Promise<string>;
  resolveTrackedUpdateTarget: (params: {
    workspaceDir: string;
    slug: string;
    lock: AuroHubSkillsLockfile;
    baseUrl?: string;
  }) => Promise<TrackedUpdateTarget>;
  readAuroHubSkillsLockfile: (workspaceDir: string) => Promise<AuroHubSkillsLockfile>;
  recordAuroHubSkillInstall: (params: {
    workspaceDir: string;
    skillDir: string;
    origin: AuroHubSkillOrigin;
    verification?: AuroHubSkillVerificationLock;
    beforePersistentApply?: () => void;
  }) => Promise<void>;
  assertAuroHubSkillInstallState: (params: {
    workspaceDir: string;
    slug: string;
    force?: boolean;
  }) => Promise<void>;
  readInstalledAuroHubSkillFiles: (params: {
    skillDir: string;
  }) => Promise<{ fileTreeSha256: string; skillFile?: AuroHubSkillFileLock }>;
  planAuroHubSkillUninstall: (params: {
    workspaceDir: string;
    slug: string;
    expectedVersion: string;
  }) => Promise<AuroHubSkillUninstallPlanResult>;
  guardTrackedSkillLocalState: (params: {
    workspaceDir: string;
    slug: string;
    previousVersion: string | null;
  }) => Promise<
    { ok: true; plan: AuroHubSkillUninstallPlan | undefined } | { ok: false; error: string }
  >;
  applyAuroHubSkillUninstall: (
    plan: AuroHubSkillUninstallPlan,
    options: {
      beforePersistentApply?: () => void;
      beforeRollback?: () => void;
      onCommittedChange?: (params: CommittedSkillChange) => Promise<void>;
    },
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
};

export type AuroHubSkillStatusLink =
  | (Omit<AuroHubSkillOrigin, "version"> & {
      status: "linked";
      valid: true;
      originPath: string;
      lockPath: string;
    })
  | {
      status: "invalid";
      valid: false;
      reason: string;
      registry?: string;
      slug?: string;
      installedVersion?: string;
      installedAt?: number;
      originPath?: string;
      lockPath?: string;
    };

export type LocalSkillCardStatus = {
  present: true;
  path: string;
  sizeBytes: number;
};
