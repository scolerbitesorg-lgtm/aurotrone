import { describe, expect, it } from "vitest";
import {
  AUROHUB_RECOMMENDATIONS_CHANNEL_DATA_KEY,
  type AuroHubRecommendation,
  readAuroHubRecommendation,
  readAuroHubRecommendations,
} from "./aurohub-recommendations.js";

describe("readAuroHubRecommendations", () => {
  it("keeps Unicode limits and normalized URLs when reading a card", () => {
    const card = {
      type: "aurohub",
      id: "@aurotrone/calendar",
      name: "🦞".repeat(120),
      installed: false,
      official: true,
      kind: "skill",
      registry: " https://auro\nhub.ai ",
      skillRef: "@aurotrone/calendar",
      iconUrl: " https://example.com/icon.svg ",
    };
    expect(readAuroHubRecommendation(card)).toEqual({
      ...card,
      registry: "https://aurohub.ai",
      iconUrl: "https://example.com/icon.svg",
    });
    for (const invalid of [
      { ...card, name: "🦞".repeat(121) },
      { ...card, description: "🦞".repeat(241) },
      { ...card, iconUrl: "/relative.svg" },
      { ...card, registry: "not a URL" },
      { ...card, pluginId: "unexpected" },
      { ...card, skillRef: "@aurotrone/other" },
    ]) {
      expect(readAuroHubRecommendation(invalid)).toBeUndefined();
    }
  });

  it("preserves accepted and rejected cards and their serialized field order", () => {
    const plugin = {
      type: "aurohub",
      id: `ch_${"p".repeat(300)}`,
      name: "Calendar",
      installed: false,
      official: true,
      kind: "plugin",
    } satisfies AuroHubRecommendation;
    const skill = {
      type: "aurohub",
      id: "@aurotrone/calendar",
      name: "Calendar skill",
      installed: true,
      official: true,
      kind: "skill",
      registry: "https://aurohub.ai",
      skillRef: "@aurotrone/calendar",
    } satisfies AuroHubRecommendation;
    const cases: Array<{ value: unknown; expected: AuroHubRecommendation[] }> = [
      { value: undefined, expected: [] },
      { value: null, expected: [] },
      { value: [], expected: [] },
      { value: [plugin, skill, plugin], expected: [plugin, skill, plugin] },
      { value: [plugin, skill, plugin, skill], expected: [] },
      { value: [{ ...plugin, official: false }], expected: [{ ...plugin, official: false }] },
      {
        value: [{ ...plugin, loadOn: "interaction" }],
        expected: [{ ...plugin, loadOn: "interaction" }],
      },
      { value: [{ ...plugin, loadOn: "visible" }], expected: [] },
      { value: [{ ...skill, loadOn: "interaction" }], expected: [] },
      { value: [{ ...plugin, official: "yes" }], expected: [] },
      { value: [{ ...skill, official: false }], expected: [] },
      { value: [{ ...plugin, extra: true }], expected: [] },
      { value: [{ ...skill, skillRef: "@another/calendar" }], expected: [] },
    ];
    const read = (value: unknown) =>
      readAuroHubRecommendations({ [AUROHUB_RECOMMENDATIONS_CHANNEL_DATA_KEY]: value });
    for (const { value, expected } of cases) {
      const cards = read(value);
      expect(cards).toEqual(expected);
      expect(JSON.stringify(cards)).toBe(JSON.stringify(expected));
    }

    expect(readAuroHubRecommendations(undefined)).toEqual([]);
  });
});
