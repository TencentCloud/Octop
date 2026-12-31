import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { OctopUser } from "@/api/modules/auth";
import type { OctopAgent } from "@/stores/agentData";
import { useAppQueryClient } from "@/query/queryClient";
import { queryKeys } from "@/query/queryKeys";
import { isAgentChatReady } from "@/utils/agentError";
import { canManageExpert, chatSkillCatalogAgentId } from "@/utils/sharedExpert";
import { showApiError } from "@/utils/showApiToast";
import { isTeamAgent } from "@/utils/teamAgent";
import {
  type SkillSpec,
  useFetchInstalledSkills,
} from "../../Agent/Skills/useSkills";
import { useChatSubagents } from "./useChatSubagents";

const EMPTY_SKILLS: SkillSpec[] = [];

export function useChatCatalogs(
  agent: OctopAgent | null,
  user: OctopUser | null,
  agentsLoading: boolean,
) {
  const { t, i18n } = useTranslation();
  const qc = useAppQueryClient();
  const fetchSkills = useFetchInstalledSkills();
  const agentId = chatSkillCatalogAgentId(
    agent?.agent_id,
    !!user && !isTeamAgent(agent) && isAgentChatReady(agent?.state, agent),
    agentsLoading,
  );
  const connection = agent?.bridge_connection_id ?? null;

  const query = useQuery(
    {
      queryKey: [
        ...queryKeys.skills.list(agentId),
        user?.id ?? null,
        connection,
        i18n.language,
      ],
      enabled: Boolean(agentId),
      staleTime: 0,
      gcTime: 0,
      queryFn: async ({ signal }) => {
        try {
          return await fetchSkills(agentId!, signal);
        } catch (error) {
          if (!signal.aborted) {
            showApiError(error, t("skills.loadFailed"), t);
          }
          throw error;
        }
      },
    },
    qc,
  );

  // Both endpoints can wake a cold expert. Wait for a successful read (even
  // an empty catalog) before requesting the owner-only subagent directory.
  const skills = agentId && query.isSuccess ? query.data : null;
  const subagentScopeKey = `${user?.id ?? ""}:${connection ?? ""}`;
  const chatSubagents = useChatSubagents(
    skills && agent && canManageExpert(agent, user) ? agentId : null,
    subagentScopeKey,
  );
  return { chatSkills: skills ?? EMPTY_SKILLS, chatSubagents };
}
