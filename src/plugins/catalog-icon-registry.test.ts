import { describe, expect, it } from "vitest";
import {
  registerAuroHubCatalogIconUrls,
  resolveAuroHubCatalogIconUrl,
} from "./catalog-icon-registry.js";

describe("AuroHub catalog icon registry", () => {
  it("only resolves exact HTTPS URLs learned from catalog responses", () => {
    registerAuroHubCatalogIconUrls([
      "https://cdn.example.com/icon.svg",
      "http://cdn.example.com/insecure.svg",
    ]);

    expect(resolveAuroHubCatalogIconUrl("https://cdn.example.com/icon.svg")).toBe(
      "https://cdn.example.com/icon.svg",
    );
    expect(resolveAuroHubCatalogIconUrl("https://cdn.example.com/other.svg")).toBeUndefined();
    expect(resolveAuroHubCatalogIconUrl("http://cdn.example.com/insecure.svg")).toBeUndefined();
    for (const invalid of [
      "https://[invalid/icon.svg",
      "https://user:password@cdn.example.com/icon.svg",
      "https://cdn.example.com/icon.svg#fragment",
      `${" ".repeat(2048)}https://cdn.example.com/icon.svg`,
    ]) {
      registerAuroHubCatalogIconUrls([invalid]);
      expect(resolveAuroHubCatalogIconUrl(invalid)).toBeUndefined();
    }
  });

  it("retains the latest 1024 registered URLs without promoting reads", () => {
    const iconUrl = (index: number) => `https://cdn.example.com/retained-icon-${index}.svg`;
    registerAuroHubCatalogIconUrls(Array.from({ length: 1024 }, (_, index) => iconUrl(index)));
    registerAuroHubCatalogIconUrls([iconUrl(0)]);
    expect(resolveAuroHubCatalogIconUrl(iconUrl(1))).toBe(iconUrl(1));

    registerAuroHubCatalogIconUrls([iconUrl(1024)]);

    expect(resolveAuroHubCatalogIconUrl(iconUrl(1))).toBeUndefined();
    expect(resolveAuroHubCatalogIconUrl(iconUrl(0))).toBe(iconUrl(0));
    expect(resolveAuroHubCatalogIconUrl(iconUrl(2))).toBe(iconUrl(2));
  });
});
