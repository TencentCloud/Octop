import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { OctopUser } from "@/api/modules/auth";
import type { OctopAgent } from "@/stores/agentData";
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
  const fetchSkills = useFetchInstalledSkills();
  const agentId = chatSkillCatalogAgentId(
    agent?.agent_id,
    !!user && !isTeamAgent(agent) && isAgentChatReady(agent?.state, agent),
    agentsLoading,
  );
  const scope = useMemo(
    () => ({
      agentId,
      userId: user?.id,
      connection: agent?.bridge_connection_id,
      language: i18n.language,
    }),
    [agentId, user?.id, agent?.bridge_connection_id, i18n.language],
  );
  const [catalog, setCatalog] = useState<{
    scope: typeof scope;
    skills: SkillSpec[];
  } | null>(null);

  useEffect(() => {
    if (!scope.agentId) return;
    const controller = new AbortController();
    const { signal } = controller;
    void fetchSkills(scope.agentId, signal)
      .then((skills) => {
        if (!signal.aborted) setCatalog({ scope, skills });
      })
      .catch((error) => {
        if (!signal.aborted) showApiError(error, t("skills.loadFailed"), t);
      });
    return () => controller.abort();
  }, [scope, fetchSkills, t]);

  // Both endpoints can wake a cold expert. Wait for a successful read (even
  // an empty catalog) before requesting the owner-only subagent directory.
  const skills = catalog?.scope === scope ? catalog.skills : null;
  const chatSubagents = useChatSubagents(
    skills && agent && canManageExpert(agent, user) ? agentId : null,
  );
  return { chatSkills: skills ?? EMPTY_SKILLS, chatSubagents };
}
