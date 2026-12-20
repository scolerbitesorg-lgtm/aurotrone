import { describe, expect, it } from "vitest";
import { parseAuroHubPluginSpec } from "./aurohub-spec.js";

describe("aurohub plugin specs", () => {
  it("parses explicit AuroHub package specs", () => {
    expect(parseAuroHubPluginSpec("aurohub:demo")).toEqual({
      name: "demo",
    });
    expect(parseAuroHubPluginSpec("aurohub:demo@1.2.3")).toEqual({
      name: "demo",
      version: "1.2.3",
    });
    expect(parseAuroHubPluginSpec("aurohub:@scope/pkg")).toEqual({
      name: "@scope/pkg",
    });
    expect(parseAuroHubPluginSpec("aurohub:@scope/pkg@1.2.3")).toEqual({
      name: "@scope/pkg",
      version: "1.2.3",
    });
    expect(parseAuroHubPluginSpec("aurohub:demo@")).toBeNull();
    expect(parseAuroHubPluginSpec("aurohub:@scope/pkg@")).toBeNull();
    expect(parseAuroHubPluginSpec("@scope/pkg")).toBeNull();
  });
});
