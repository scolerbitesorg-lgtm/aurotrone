import { expect, it, vi } from "vitest";

// mock-isolation: Evaluating the npm installer fails this cold-import contract.
vi.mock("../plugins/install-npm.js", () => {
  throw new Error("Empty plugin maintenance loaded the npm installer");
});
// mock-isolation: Evaluating the AuroHub installer fails this cold-import contract.
vi.mock("../plugins/aurohub.js", () => {
  throw new Error("Empty plugin maintenance loaded the AuroHub installer");
});
// mock-isolation: Evaluating the Git installer fails this cold-import contract.
vi.mock("../plugins/git-install.js", () => {
  throw new Error("Empty plugin maintenance loaded the Git installer");
});
// mock-isolation: Evaluating the marketplace installer fails this cold-import contract.
vi.mock("../plugins/marketplace.js", () => {
  throw new Error("Empty plugin maintenance loaded the marketplace installer");
});

it("loads the plugin maintenance command without importing an installer", async () => {
  const { maintainPlugins } = await import("./plugins.js");
  expect(maintainPlugins).toBeTypeOf("function");
});
