import type { SkillsState } from "../../lib/skills/index.ts";

export function createSkillsData(): Omit<SkillsState, "client" | "connected" | "runtimeConfig"> {
  return {
    skillsAgentId: null,
    skillsAgentRevision: 0,
    skillsLoading: false,
    skillsReport: null,
    skillsError: null,
    skillOperation: null,
    skillEdits: {},
    skillMessages: {},
    aurohubSearchResults: null,
    aurohubDetail: null,
    aurohubDetailRef: null,
    aurohubDetailError: null,
    aurohubInstallMessage: null,
    aurohubVerdicts: {},
    aurohubVerdictsError: null,
    skillCardContents: {},
    skillCardContentKeys: {},
    skillCardReads: {},
    skillsRead: null,
    aurohubVerdictsRead: null,
    skillCardErrors: {},
    aurohubIconUrls: {},
  };
}
