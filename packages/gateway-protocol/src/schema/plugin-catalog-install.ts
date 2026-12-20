import { Type } from "typebox";
import { closedObject } from "./closed-object.js";
import { NonEmptyString } from "./primitives.js";

export const PluginCatalogAuroHubInstallSchema = closedObject({
  source: Type.Literal("aurohub"),
  packageName: NonEmptyString,
});

export const PluginCatalogOfficialInstallSchema = closedObject({
  source: Type.Literal("official"),
  pluginId: NonEmptyString,
});

export const PluginCatalogInstallActionSchema = Type.Union([
  PluginCatalogAuroHubInstallSchema,
  PluginCatalogOfficialInstallSchema,
]);
