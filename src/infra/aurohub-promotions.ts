import { isRecord as isJsonObject } from "@aurotrone/normalization-core/record-coerce";
import {
  fetchAuroHubJson,
  readAuroHubBooleanField,
  readAuroHubNonEmptyStringFields,
  readAuroHubStringArrayField,
  readAuroHubStringField,
  readRequiredAuroHubBooleanField,
  readRequiredAuroHubNumberField,
  readRequiredAuroHubStringField,
} from "./aurohub-client.js";
import { parseRegistryNpmSpec } from "./npm-registry-spec.js";

type AuroHubPromotionModel = {
  modelRef: string;
  alias?: string;
  suggestedDefault?: boolean;
};

export type AuroHubPromotion = {
  slug: string;
  title: string;
  blurb: string;
  sponsor?: string;
  status: string;
  active: boolean;
  startsAt: number;
  endsAt: number;
  provider?: string;
  authChoiceId?: string;
  pluginNames?: string[];
  models: AuroHubPromotionModel[];
  signupUrl?: string;
  docsUrl?: string;
  launchPageUrl?: string;
};

const AUROHUB_PROMOTION_MODEL_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/;

function parseAuroHubPromotionModel(value: unknown, context: string): AuroHubPromotionModel {
  if (!isJsonObject(value)) {
    throw new Error(`Malformed AuroHub ${context}: expected each model to be an object.`);
  }
  const modelRef = readRequiredAuroHubStringField(value, "modelRef", context);
  if (!AUROHUB_PROMOTION_MODEL_REF_RE.test(modelRef)) {
    throw new Error(`Malformed AuroHub ${context}: modelRef contains unsupported characters.`);
  }
  const model: AuroHubPromotionModel = {
    modelRef,
    ...readAuroHubNonEmptyStringFields(value, ["alias"], context),
  };
  const suggestedDefault = readAuroHubBooleanField(value, "suggestedDefault", context);
  if (suggestedDefault !== undefined) {
    model.suggestedDefault = suggestedDefault;
  }
  return model;
}

const AUROHUB_PROMOTION_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

const AUROHUB_PROMOTION_IDENTIFIER_RE = /^[A-Za-z0-9][A-Za-z0-9._@/-]*$/;

function parseAuroHubPromotion(value: unknown): AuroHubPromotion {
  const context = "promotion";
  if (!isJsonObject(value)) {
    throw new Error(`Malformed AuroHub ${context}: expected an object.`);
  }
  const modelsRaw = value.models;
  if (!Array.isArray(modelsRaw) || modelsRaw.length === 0) {
    throw new Error(`Malformed AuroHub ${context}: expected models to be a non-empty array.`);
  }
  const slug = readRequiredAuroHubStringField(value, "slug", context);
  if (!AUROHUB_PROMOTION_SLUG_RE.test(slug)) {
    throw new Error(`Malformed AuroHub ${context}: slug must be lowercase [a-z0-9-].`);
  }
  const startsAt = readRequiredAuroHubNumberField(value, "startsAt", context);
  const endsAt = readRequiredAuroHubNumberField(value, "endsAt", context);
  if (endsAt <= startsAt) {
    throw new Error(`Malformed AuroHub ${context}: promotion window must end after it starts.`);
  }
  const promotion: Omit<AuroHubPromotion, "status" | "active"> = {
    slug,
    title: readRequiredAuroHubStringField(value, "title", context),
    blurb: readRequiredAuroHubStringField(value, "blurb", context),
    startsAt,
    endsAt,
    models: modelsRaw.map((entry) => parseAuroHubPromotionModel(entry, context)),
    ...readAuroHubNonEmptyStringFields(
      value,
      ["sponsor", "signupUrl", "docsUrl", "launchPageUrl"],
      context,
    ),
  };
  const identifierFields = ["provider", "authChoiceId"] as const;
  for (const field of identifierFields) {
    const parsed = readAuroHubStringField(value, field, context);
    if (!parsed) {
      continue;
    }
    if (!AUROHUB_PROMOTION_IDENTIFIER_RE.test(parsed)) {
      throw new Error(`Malformed AuroHub ${context}: ${field} contains unsupported characters.`);
    }
    promotion[field] = parsed;
  }
  const pluginNames = readAuroHubStringArrayField(value, "pluginNames", context);
  if (pluginNames && pluginNames.length > 0) {
    for (const name of pluginNames) {
      const parsed = parseRegistryNpmSpec(name);
      if (!parsed || parsed.selectorKind !== "none" || parsed.name !== name) {
        throw new Error(
          `Malformed AuroHub ${context}: pluginNames must contain npm package names.`,
        );
      }
    }
    promotion.pluginNames = pluginNames;
  }
  return {
    ...promotion,
    status: readRequiredAuroHubStringField(value, "status", context),
    active: readRequiredAuroHubBooleanField(value, "active", context),
  };
}

export async function fetchAuroHubPromotions(): Promise<AuroHubPromotion[]> {
  const response = await fetchAuroHubJson<unknown>({
    path: "/api/v1/promotions",
  });
  if (!isJsonObject(response) || !Array.isArray(response.promotions)) {
    throw new Error("Malformed AuroHub promotions response: expected a promotions array.");
  }
  return response.promotions.map((entry) => parseAuroHubPromotion(entry));
}

export async function fetchAuroHubPromotion(params: { slug: string }): Promise<AuroHubPromotion> {
  const response = await fetchAuroHubJson<unknown>({
    path: `/api/v1/promotions/${encodeURIComponent(params.slug)}`,
  });
  return parseAuroHubPromotion(response);
}
