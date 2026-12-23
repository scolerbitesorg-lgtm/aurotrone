import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  decisionsFilePath,
  getDecision,
  listDecisions,
  recordDecision,
  renderDecisions,
} from "./decisions-ledger.js";

let dir = "";

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "decisions-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const env = (): NodeJS.ProcessEnv => ({ AUROTRONE_DECISIONS_FILE: path.join(dir, "decisions.json") });

describe("decisions ledger", () => {
  it("requires a title and a choice", async () => {
    const missingTitle = await recordDecision({ choice: "use pnpm" }, env());
    const missingChoice = await recordDecision({ title: "package manager" }, env());
    expect("error" in missingTitle).toBe(true);
    expect("error" in missingChoice).toBe(true);
  });

  it("records a decision with its reason and reads it back", async () => {
    const recorded = await recordDecision(
      { title: "package manager", choice: "pnpm", why: "workspace support", tags: ["Tooling"] },
      env(),
    );
    expect("item" in recorded).toBe(true);
    if (!("item" in recorded)) {
      return;
    }
    const loaded = await getDecision(recorded.item.id, env());
    expect(loaded?.choice).toBe("pnpm");
    expect(loaded?.why).toBe("workspace support");
    expect(loaded?.tags).toEqual(["tooling"]);
    expect(loaded?.status).toBe("current");
  });

  it("lists newest first and filters by tag", async () => {
    await recordDecision({ title: "first call", choice: "alpha", tags: ["infra"] }, env());
    await recordDecision({ title: "second call", choice: "beta", tags: ["ui"] }, env());
    const all = await listDecisions({}, env());
    expect(all.map((entry) => entry.choice)).toEqual(["beta", "alpha"]);
    const infra = await listDecisions({ tag: "infra" }, env());
    expect(infra.map((entry) => entry.choice)).toEqual(["alpha"]);
  });

  it("supersedes the old entry instead of editing it", async () => {
    const first = await recordDecision({ title: "deploy target", choice: "studio" }, env());
    if (!("item" in first)) {
      throw new Error("first decision was not recorded");
    }
    const second = await recordDecision(
      { title: "deploy target", choice: "kaggle", supersedes: first.item.id },
      env(),
    );
    expect("item" in second).toBe(true);
    const current = await listDecisions({}, env());
    expect(current.map((entry) => entry.choice)).toEqual(["kaggle"]);
    const history = await listDecisions({ status: "all" }, env());
    expect(history).toHaveLength(2);
    expect(history[1]?.status).toBe("superseded");
    expect(history[1]?.supersededBy).toBe(second.item.id);
  });

  it("refuses to supersede a decision that does not exist", async () => {
    const result = await recordDecision({ title: "x", choice: "y", supersedes: 42 }, env());
    expect("error" in result).toBe(true);
  });

  it("renders one line per decision and says so when empty", async () => {
    expect(renderDecisions([])).toBe("(no decisions recorded)");
    const recorded = await recordDecision(
      { title: "cache policy", choice: "warm caches", why: "cold builds cost 10 minutes" },
      env(),
    );
    if (!("item" in recorded)) {
      throw new Error("decision was not recorded");
    }
    expect(renderDecisions([recorded.item])).toBe(
      "#1 cache policy -> warm caches (why: cold builds cost 10 minutes)",
    );
  });

  it("points at a per-user file unless told otherwise", () => {
    expect(decisionsFilePath({})).toBe(path.join(os.homedir(), ".aurotrone", "decisions.json"));
    expect(decisionsFilePath({ AUROTRONE_DECISIONS_FILE: "/tmp/x.json" })).toBe("/tmp/x.json");
  });
});
