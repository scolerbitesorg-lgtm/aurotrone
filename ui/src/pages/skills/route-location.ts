import type { RouteLocation } from "@aurotrone/uirouter";
import {
  INTERNAL_SKILL_SETTINGS_PATH_PARAM,
  INTERNAL_SKILLS_PATH_PARAM,
  pathForAuroHubSkill,
  pathForRoute,
  restoreBridgedRouteLocation,
  skillPageFromPath,
  type SkillPageRef,
} from "../../app-route-paths.ts";

export function skillsRouteLocation(location: RouteLocation): RouteLocation {
  return restoreBridgedRouteLocation(
    restoreBridgedRouteLocation(location, INTERNAL_SKILLS_PATH_PARAM),
    INTERNAL_SKILL_SETTINGS_PATH_PARAM,
  );
}

export function skillPageForLocation(location: RouteLocation, basePath = ""): SkillPageRef | null {
  return skillPageFromPath(skillsRouteLocation(location).pathname, basePath);
}

export function canonicalSkillsRouteLocation(
  location: RouteLocation,
  basePath = "",
): RouteLocation | null {
  if (location.pathname !== pathForRoute("skills", basePath)) {
    return null;
  }
  const search = new URLSearchParams(location.search);
  const ref = search.get("aurohub")?.trim();
  if (!ref) {
    return null;
  }
  let pathname: string;
  try {
    pathname = pathForAuroHubSkill(ref, basePath);
  } catch {
    return null;
  }
  search.delete("aurohub");
  const rest = search.toString();
  return { pathname, search: rest ? `?${rest}` : "", hash: location.hash };
}
