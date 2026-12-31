import { createContext, useContext, type ReactNode } from "react";
import type { TFunction } from "i18next";

import type { OctopUser } from "../api/modules/auth";
import type { AgentSubagentSummary } from "../api/modules/subagents";
import type { TeamMemberSummary } from "../api/modules/teams";
import type { OctopAgent } from "../context/AgentContext";
import type { SkillLabelInput } from "../pages/Agent/Skills/skillDisplayNames";

export interface AgentProfileDetail {
  name: string;
  description: string | null;
}

export interface AgentProfileSkill {
  slug?: string;
  name: string;
  description?: string;
  enabled?: boolean;
  kind?: "builtin" | "workspace";
  emoji?: string;
  icon_url?: string;
}

export interface AgentProfileState {
  loading: boolean;
  agent: OctopAgent | null;
  t: TFunction;
  detail: AgentProfileDetail | null;
  visibleTeamMembers: TeamMemberSummary[];
  agents: OctopAgent[];
  viewerId: OctopUser["id"] | undefined;
  workspaceFiles: string[];
  setWorkspaceDrawerOpen: (open: boolean) => void;
  filesLoading: boolean;
  displayName: (path: string) => string;
  openFileView: (filePath: string) => Promise<void>;
  agentSkills: AgentProfileSkill[];
  setSkillCatalogOpen: (open: boolean) => void;
  skillDisplayName: (skill: SkillLabelInput) => string;
  subagents: AgentSubagentSummary[];
  setSubagentCatalogOpen: (open: boolean) => void;
}

const Ctx = createContext<AgentProfileState | null>(null);

export function AgentProfileStateProvider({
  value,
  children,
}: {
  value: AgentProfileState;
  children: ReactNode;
}) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAgentProfileContext(): AgentProfileState {
  const value = useContext(Ctx);
  if (!value) {
    throw new Error("Agent profile state is unavailable");
  }
  return value;
}
