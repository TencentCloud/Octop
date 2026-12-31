import { useQuery } from "@tanstack/react-query";
import { swarmApi, type SwarmBoard } from "@/api/modules/swarm";
import type { OctopAgent } from "@/context/AgentContext";
import { queryKeys } from "@/query/queryKeys";

export function ownsSwarmTeam(agent: OctopAgent, userId: number) {
  return !agent.bridge && agent.is_owner !== false && agent.user_id === userId;
}

export function isSwarmRunning(board: SwarmBoard | null | undefined) {
  return (
    !!board &&
    ["planning", "claiming", "working", "reviewing"].includes(board.phase)
  );
}

export function useSwarmBoard(teamId: string, userId: number) {
  return useQuery({
    queryKey: queryKeys.swarm(userId, teamId),
    queryFn: ({ signal }) => swarmApi.current(teamId, signal),
    staleTime: 0,
    refetchInterval: (q) => (isSwarmRunning(q.state.data) ? 1500 : false),
  });
}
