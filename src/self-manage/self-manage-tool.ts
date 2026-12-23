// The one entry point the agent calls to look at itself. The gate runs first, every time, so a
// non-owner learns nothing: not the tool list, not the config, not even that the tool exists.

import {
  decideSelfManage,
  SELF_MANAGE_DENIED_TEXT,
  type SelfManageCaller,
  type SelfManagePolicy,
} from "./owner-gate.js";
import { inspectSelf, renderInspectSnapshot, type InspectDeps } from "./self-inspect.js";

export const SELF_MANAGE_TOOL_NAME = "self_manage";

export const SELF_MANAGE_TOOL_DESCRIPTION =
  "Owner only. Inspect this agent's own tools, skills, config, instructions, processes, disk, memory and recent logs.";

export type SelfManageToolInput = {
  action?: "inspect";
  logLimit?: number;
};

export type SelfManageToolResult =
  | {
      ok: true;
      text: string;
      details: { tools: number; skills: number; processes: number };
    }
  | { ok: false; error: string };

export type SelfManageToolContext = {
  caller: SelfManageCaller;
  policy: SelfManagePolicy;
  deps: InspectDeps;
};

export async function runSelfManageTool(
  input: SelfManageToolInput,
  ctx: SelfManageToolContext,
): Promise<SelfManageToolResult> {
  const decision = decideSelfManage(ctx.caller, ctx.policy);
  if (!decision.allowed) {
    return { ok: false, error: SELF_MANAGE_DENIED_TEXT };
  }
  const action = input.action ?? "inspect";
  if (action !== "inspect") {
    return { ok: false, error: `unknown self-manage action: ${String(action)}` };
  }
  const snapshot = await inspectSelf(ctx.deps, { logLimit: input.logLimit });
  return {
    ok: true,
    text: renderInspectSnapshot(snapshot),
    details: {
      tools: snapshot.tools.length,
      skills: snapshot.skills.length,
      processes: snapshot.processes.length,
    },
  };
}
