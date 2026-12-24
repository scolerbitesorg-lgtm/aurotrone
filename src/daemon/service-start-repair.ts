import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isMissingPathError } from "../infra/errno.js";
import { isPathInside } from "../infra/path-guards.js";
import { parseTcpPort, parseTcpPortFromArgs } from "../infra/tcp-port.js";
import { resolveServiceEntrypoint, resolveServiceEntrypointIndex } from "./service-layout.js";
import type { GatewayServiceStartRepairIssue, GatewayServiceState } from "./service-types.js";

const TEMP_PROGRAM_ROOTS = [os.tmpdir(), "/tmp", "/private/tmp", "/var/tmp"]
  .map((entry) => path.resolve(entry))
  .filter((root) => root !== path.parse(root).root);
export function collectGatewayServiceStartRepairIssues(
  state: GatewayServiceState,
  expectedPort?: number,
): GatewayServiceStartRepairIssue[] {
  const command = state.command;
  if (state.loadState.status !== "loaded" || !command) {
    return [];
  }
  const issues: GatewayServiceStartRepairIssue[] = [];
  const servicePort =
    parseTcpPortFromArgs(command.programArguments) ??
    parseTcpPort(command.environment?.AUROTRONE_GATEWAY_PORT ?? "");
  if (expectedPort !== undefined && servicePort !== null && servicePort !== expectedPort) {
    issues.push({
      message: `service port ${servicePort} does not match current gateway config port ${expectedPort}`,
    });
  }
  const entrypoint = resolveServiceEntrypoint(command);
  const entrypointIndex = resolveServiceEntrypointIndex(command.programArguments);
  const entrypointArgument =
    entrypointIndex === undefined ? undefined : command.programArguments[entrypointIndex];
  // A relative program argument runs inside the service's own working directory, so the
  // daemon cannot say whether it exists from here. Only absolute program paths are inspected.
  const inspectableEntrypoint =
    entrypointArgument && path.isAbsolute(entrypointArgument) ? entrypoint : undefined;
  for (const candidate of new Set([command.programArguments[0], inspectableEntrypoint])) {
    if (!candidate || !path.isAbsolute(candidate)) {
      continue;
    }
    const resolved = path.resolve(candidate);
    try {
      fs.accessSync(candidate);
    } catch (error) {
      // A path that is not there is missing first; "temporary" describes a file that exists
      // only for the lifetime of a build, which is a different repair.
      issues.push({
        message: `service command points at a missing path: ${candidate}`,
        ...(candidate === entrypoint && isMissingPathError(error)
          ? { missingEntrypoint: entrypoint }
          : {}),
      });
      continue;
    }
    if (TEMP_PROGRAM_ROOTS.some((root) => isPathInside(root, resolved))) {
      issues.push({
        message: `service command points at a temporary path: ${candidate}`,
      });
    }
  }
  return issues;
}

export function formatGatewayServiceStartRepairIssues(
  issues: GatewayServiceStartRepairIssue[],
): string {
  return issues.map((issue) => issue.message).join("; ");
}
