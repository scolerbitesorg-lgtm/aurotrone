import { isRecord } from "@aurotrone/normalization-core/record-coerce";
import type { SkillsCategoriesResult } from "../../packages/gateway-protocol/src/schema/skills-search.js";
import {
  AuroHubRequestError,
  fetchAuroHubJson,
  isDefaultAuroHubBaseUrl,
  readAuroHubStringField,
  readRequiredAuroHubStringField,
  type AuroHubFetchOptions,
} from "./aurohub-client.js";

export async function fetchAuroHubSkillCategories(
  params: AuroHubFetchOptions = {},
): Promise<SkillsCategoriesResult> {
  let value: unknown;
  try {
    value = await fetchAuroHubJson<unknown>({
      ...params,
      path: "/api/v1/skills/-/categories",
      skipAuth: !params.token && isDefaultAuroHubBaseUrl(params.baseUrl),
    });
  } catch (error) {
    if (error instanceof AuroHubRequestError && error.status === 404) {
      return { categories: [] };
    }
    throw error;
  }
  if (!isRecord(value) || !Array.isArray(value.categories)) {
    throw new Error("Malformed AuroHub skill categories: expected a category array.");
  }
  return {
    categories: value.categories.map((row) => {
      if (!isRecord(row)) {
        throw new Error("Malformed AuroHub skill category: expected an object.");
      }
      return {
        slug: readRequiredAuroHubStringField(row, "slug", "skill category"),
        label: readRequiredAuroHubStringField(row, "label", "skill category"),
        description: readAuroHubStringField(row, "description", "skill category") || undefined,
        icon: readAuroHubStringField(row, "icon", "skill category") || undefined,
      };
    }),
  };
}
