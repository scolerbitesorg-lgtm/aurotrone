import { describe, expect, it } from "vitest";
import { SELF_MANAGE_DENIED_TEXT } from "./owner-gate.js";
import { runSelfManageTool, type SelfManageToolContext } from "./self-manage-tool.js";
import type { InspectDeps } from "./self-inspect.js";

const deps: InspectDeps = {
  listTools: () => ["bash", "browser"],
  listSkills: () => ["files"],
  readConfig: () => ({ gateway: { token: "hidden" } }),
  readInstructions: () => null,
  readProcesses: () => ["gateway"],
  readDisk: () => ({ usedBytes: 1, totalBytes: 2 }),
  readMemory: () => ({ freeBytes: 1, totalBytes: 2 }),
  readLogs: () => ["line"],
};

const owner: SelfManageToolContext = {
  caller: { channel: "telegram", telegramUserId: "232020418" },
  policy: { ownerTelegramIds: ["232020418"] },
  deps,
};

const stranger: SelfManageToolContext = {
  caller: { channel: "telegram", telegramUserId: "42" },
  policy: { ownerTelegramIds: ["232020418"] },
  deps,
};

describe("self manage tool", () => {
  it("gives the owner a readable snapshot", async () => {
    const result = await runSelfManageTool({ action: "inspect" }, owner);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.text).toContain("tools (2)");
    expect(result.details).toEqual({ tools: 2, skills: 1, processes: 1 });
  });

  it("gives a stranger nothing but the denial", async () => {
    const result = await runSelfManageTool({ action: "inspect" }, stranger);
    expect(result).toEqual({ ok: false, error: SELF_MANAGE_DENIED_TEXT });
  });

  it("refuses an unknown action even for the owner", async () => {
    const result = await runSelfManageTool({ action: "restart" as "inspect" }, owner);
    expect(result.ok).toBe(false);
  });

  it("never leaks a secret through the tool text", async () => {
    const result = await runSelfManageTool({ action: "inspect" }, owner);
    expect(result.ok && result.text).not.toContain("hidden");
  });
});
