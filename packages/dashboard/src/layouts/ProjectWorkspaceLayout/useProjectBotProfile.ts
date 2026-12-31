import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { request } from "@/api/request";
import {
  listAgentSubagents,
  type AgentSubagentSummary,
} from "@/api/modules/subagents";
import { teamsApi, type TeamMemberSummary } from "@/api/modules/teams";
import {
  isAtomDeprecated,
  memoryDashboardApi,
  type AtomItem,
} from "@/api/modules/memoryDashboard";
import type {
  AgentProfileDetail,
  AgentProfileSkill,
} from "@/components/agentProfileContext";
import { useAgent, type OctopAgent } from "@/context/AgentContext";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { fetchConfigMdFiles } from "@/pages/Experts/components/expertFileGroups";
import { isAgentChatReady } from "@/utils/agentError";
import { isTeamAgent } from "@/utils/teamAgent";

export type BotInspectorTab =
  | "members"
  | "config"
  | "skills"
  | "subagents"
  | "memory";

function workspaceSkills(skills: AgentProfileSkill[]): AgentProfileSkill[] {
  return skills.filter((s) => s.kind !== "builtin");
}

async function loadAgentProfileDetail(
  agentId: string,
  fallbackName: string,
  fallbackDescription: string | null | undefined,
  memberIds: string[] | undefined,
  isTeam: boolean,
): Promise<{ detail: AgentProfileDetail; members: TeamMemberSummary[] }> {
  if (isTeam) {
    try {
      const team = await teamsApi.get(agentId);
      return {
        detail: {
          name: team.name,
          description: team.description ?? null,
        },
        members: team.members,
      };
    } catch {
      return {
        detail: {
          name: fallbackName,
          description: fallbackDescription ?? null,
        },
        members: (memberIds ?? []).map((id) => ({
          agent_id: id,
          name: id,
        })),
      };
    }
  }
  try {
    const ag = await request<AgentProfileDetail>(`/agents/${agentId}`);
    return { detail: ag, members: [] };
  } catch {
    return {
      detail: {
        name: fallbackName,
        description: fallbackDescription ?? null,
      },
      members: [],
    };
  }
}

export function useProjectBotProfile(
  agent: OctopAgent,
  activeTab: BotInspectorTab,
) {
  const { t } = useTranslation();
  const { agents, setActiveAgent } = useAgent((s) => ({
    agents: s.agents,
    setActiveAgent: s.setActiveAgent,
  }));
  const viewerId = useCurrentUser()?.id;

  const agentId = agent.agent_id;
  const isTeam = isTeamAgent(agent);
  const ready = isAgentChatReady(agent.state);

  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState<AgentProfileDetail | null>(null);
  const [teamMembers, setTeamMembers] = useState<TeamMemberSummary[]>([]);

  const [workspaceFiles, setWorkspaceFiles] = useState<string[]>([]);
  const [filesLoading, setFilesLoading] = useState(false);

  const [agentSkills, setAgentSkills] = useState<AgentProfileSkill[]>([]);
  const [skillsLoading, setSkillsLoading] = useState(false);

  const [subagents, setSubagents] = useState<AgentSubagentSummary[]>([]);
  const [subagentsLoading, setSubagentsLoading] = useState(false);

  const [memoryQuery, setMemoryQuery] = useState("");
  const [atoms, setAtoms] = useState<AtomItem[]>([]);
  const [memoryLoading, setMemoryLoading] = useState(false);
  const [memoryCount, setMemoryCount] = useState<number | null>(null);
  const [addingMemory, setAddingMemory] = useState(false);
  const [newMemoryText, setNewMemoryText] = useState("");
  const [savingMemory, setSavingMemory] = useState(false);
  const [memoryError, setMemoryError] = useState<string | null>(null);

  // Reset memory UI state when switching agents
  useEffect(() => {
    setMemoryQuery("");
    setAtoms([]);
    setMemoryCount(null);
    setAddingMemory(false);
    setNewMemoryText("");
    setMemoryError(null);
  }, [agentId]);

  // Load agent detail, team members, config files, skills, and subagents
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setDetail(null);
    setTeamMembers([]);
    setWorkspaceFiles([]);
    setAgentSkills([]);
    setSubagents([]);
    setFilesLoading(ready);
    setSkillsLoading(!isTeam && ready);
    setSubagentsLoading(!isTeam && ready);

    const load = async () => {
      const result = await loadAgentProfileDetail(
        agentId,
        agent.name,
        agent.description,
        agent.member_ids,
        isTeam,
      );
      if (cancelled) return;
      setDetail(result.detail);
      if (isTeam) {
        setTeamMembers(result.members);
      }
      setLoading(false);

      if (!ready) {
        setFilesLoading(false);
        setSkillsLoading(false);
        setSubagentsLoading(false);
        return;
      }

      void fetchConfigMdFiles(agentId)
        .then((files) => {
          if (!cancelled) setWorkspaceFiles(files);
        })
        .catch(() => {
          if (!cancelled) setWorkspaceFiles([]);
        })
        .finally(() => {
          if (!cancelled) setFilesLoading(false);
        });

      if (!isTeam) {
        void request<AgentProfileSkill[]>(`/agents/${agentId}/skills`)
          .then((skills) => {
            if (!cancelled) {
              setAgentSkills(
                Array.isArray(skills) ? workspaceSkills(skills) : [],
              );
            }
          })
          .catch(() => {
            if (!cancelled) setAgentSkills([]);
          })
          .finally(() => {
            if (!cancelled) setSkillsLoading(false);
          });

        void listAgentSubagents(agentId)
          .then((rows) => {
            if (!cancelled) setSubagents(Array.isArray(rows) ? rows : []);
          })
          .catch(() => {
            if (!cancelled) setSubagents([]);
          })
          .finally(() => {
            if (!cancelled) setSubagentsLoading(false);
          });
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [agentId, agent.name, agent.description, agent.member_ids, isTeam, ready]);

  // Lazy-fetch memory atoms when the memory tab is active
  useEffect(() => {
    if (activeTab !== "memory") return;
    let cancelled = false;
    const trimmed = memoryQuery.trim();
    const queryParam = trimmed.length > 0 ? trimmed : undefined;
    async function loadMemory() {
      setMemoryLoading(true);
      let items: AtomItem[] = [];
      try {
        const res = await memoryDashboardApi.listAtoms(agentId, {
          limit: 30,
          query: queryParam,
        });
        items = res.items;
      } catch {
        items = [];
      }
      if (!cancelled) {
        const filtered = Array.isArray(items)
          ? items.filter((item) => !isAtomDeprecated(item))
          : [];
        setAtoms(filtered);
        if (!queryParam) {
          setMemoryCount(filtered.length);
        }
        setMemoryLoading(false);
      }
    }
    void loadMemory();
    return () => {
      cancelled = true;
    };
  }, [activeTab, agentId, memoryQuery]);

  const reloadSkills = useCallback(async () => {
    if (isTeam || !ready) return;
    let skills: AgentProfileSkill[] = [];
    let ok = false;
    try {
      skills = await request<AgentProfileSkill[]>(`/agents/${agentId}/skills`);
      ok = true;
    } catch {
      /* non-critical */
    }
    if (ok) {
      setAgentSkills(Array.isArray(skills) ? workspaceSkills(skills) : []);
    }
  }, [agentId, isTeam, ready]);

  const reloadSubagents = useCallback(async () => {
    if (isTeam || !ready) return;
    let rows: AgentSubagentSummary[] = [];
    let ok = false;
    try {
      rows = await listAgentSubagents(agentId);
      ok = true;
    } catch {
      /* non-critical */
    }
    if (ok) {
      setSubagents(Array.isArray(rows) ? rows : []);
    }
  }, [agentId, isTeam, ready]);

  const handleSaveMemory = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      const assertion = newMemoryText.trim();
      if (!assertion || savingMemory) return;
      setSavingMemory(true);
      setMemoryError(null);
      let created: AtomItem | null = null;
      let failed = false;
      try {
        const res = await memoryDashboardApi.createAtom(agentId, {
          assertion,
          entity_name: t("project.bot.defaultMemoryTopic", "偏好与约定"),
          entity_type: "Fact",
          kind: "Preference",
        });
        created = res.atom;
      } catch {
        failed = true;
      }
      setSavingMemory(false);
      if (failed) {
        setMemoryError(
          t("project.bot.memorySaveError", "保存失败，请稍后重试"),
        );
        return;
      }
      if (created) {
        setAtoms((prev) => [created, ...prev]);
        setMemoryCount((prev) => (prev ?? 0) + 1);
      }
      setNewMemoryText("");
      setAddingMemory(false);
    },
    [agentId, newMemoryText, savingMemory, t],
  );

  const installedSlugs = useMemo(
    () => new Set(subagents.map((s) => s.slug)),
    [subagents],
  );

  const visibleTeamMembers = useMemo(
    () =>
      teamMembers.map((member) => {
        const found = agents.find((item) => item.agent_id === member.agent_id);
        if (!found) return member;
        return {
          ...member,
          name: found.name || member.name,
          color: found.color ?? member.color,
          icon_name: found.icon_name ?? member.icon_name,
          icon_url: found.icon_url ?? member.icon_url,
          state: found.state || member.state,
          kind: found.kind || member.kind,
          managed_runner:
            (found.kind === "managed" &&
            typeof found.config?.managed_runner === "string"
              ? found.config.managed_runner
              : null) || member.managed_runner,
        };
      }),
    [teamMembers, agents],
  );

  return {
    agentId,
    isTeam,
    ready,
    agents,
    viewerId,
    setActiveAgent,
    loading,
    detail,
    visibleTeamMembers,
    workspaceFiles,
    filesLoading,
    agentSkills,
    skillsLoading,
    reloadSkills,
    subagents,
    subagentsLoading,
    installedSlugs,
    reloadSubagents,
    memoryQuery,
    setMemoryQuery,
    atoms,
    memoryLoading,
    memoryCount,
    addingMemory,
    setAddingMemory,
    newMemoryText,
    setNewMemoryText,
    savingMemory,
    memoryError,
    setMemoryError,
    handleSaveMemory,
  };
}
