import { describe, expect, it } from "vitest";
import { inspectSelf, redactConfig, renderInspectSnapshot, type InspectDeps } from "./self-inspect.js";

const deps: InspectDeps = {
  listTools: () => ["browser", "bash"],
  listSkills: () => ["files", "messaging"],
  readConfig: () => ({
    gateway: { port: 18790, token: "should-not-leak" },
    providers: [{ name: "x", apiKey: "also-hidden" }],
  }),
  readInstructions: () => "be brief",
  readProcesses: () => ["gateway", "node-host"],
  readDisk: () => ({ usedBytes: 10 * 1024 * 1024, totalBytes: 100 * 1024 * 1024 }),
  readMemory: () => ({ freeBytes: 512 * 1024 * 1024, totalBytes: 2048 * 1024 * 1024 }),
  readLogs: (limit) => Array.from({ length: limit }, (_, index) => `line ${index + 1}`),
};

describe("self inspect", () => {
  it("gathers what the agent can see about itself", async () => {
    const snapshot = await inspectSelf(deps, { logLimit: 3 });
    expect(snapshot.tools).toEqual(["bash", "browser"]);
    expect(snapshot.skills).toEqual(["files", "messaging"]);
    expect(snapshot.processes).toHaveLength(2);
    expect(snapshot.logs).toHaveLength(3);
    expect(snapshot.disk.totalBytes).toBe(100 * 1024 * 1024);
  });

  it("never carries a secret value into the snapshot", async () => {
    const snapshot = await inspectSelf(deps);
    const text = JSON.stringify(snapshot.config);
    expect(text).not.toContain("should-not-leak");
    expect(text).not.toContain("also-hidden");
    expect(text).toContain("***");
  });

  it("keeps the key and hides the value", () => {
    expect(redactConfig({ gateway: { token: "abc" }, plain: 1 })).toEqual({
      gateway: { token: "***" },
      plain: 1,
    });
  });

  it("renders a compact summary", async () => {
    const text = renderInspectSnapshot(await inspectSelf(deps, { logLimit: 2 }));
    expect(text).toContain("tools (2): bash, browser");
    expect(text).toContain("instructions: 8 chars");
    expect(text).toContain("logs (last 2)");
  });

  it("clamps the log limit", async () => {
    const snapshot = await inspectSelf(deps, { logLimit: 10_000 });
    expect(snapshot.logs).toHaveLength(200);
  });
});
