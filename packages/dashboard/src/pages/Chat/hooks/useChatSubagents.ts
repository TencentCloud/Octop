import { useQuery } from "@tanstack/react-query";
import {
  listAgentSubagents,
  type AgentSubagentSummary,
} from "@/api/modules/subagents";
import { useAppQueryClient } from "@/query/queryClient";
import { queryKeys } from "@/query/queryKeys";

const EMPTY_SUBAGENTS: AgentSubagentSummary[] = [];

/** Installed workspace subagents for the running chat agent (empty if not ready). */
export function useChatSubagents(
  agentId: string | null,
  scopeKey?: string | null,
): AgentSubagentSummary[] {
  const qc = useAppQueryClient();
  const query = useQuery(
    {
      queryKey: scopeKey
        ? [...queryKeys.subagents.list(agentId), scopeKey]
        : queryKeys.subagents.list(agentId),
      enabled: Boolean(agentId),
      staleTime: 0,
      gcTime: 0,
      queryFn: ({ signal }) =>
        listAgentSubagents(agentId!, signal).catch(() => EMPTY_SUBAGENTS),
    },
    qc,
  );

  return agentId ? (query.data ?? EMPTY_SUBAGENTS) : EMPTY_SUBAGENTS;
}
