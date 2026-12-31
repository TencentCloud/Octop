import { useQuery } from "@tanstack/react-query";
import { octopSettingsApi } from "../api/modules/settings";
import { useAppQueryClient } from "../query/queryClient";
import { queryKeys } from "../query/queryKeys";

/** Whether tool-approval UI should show (HITL or command-guard require_approval). */
export function useHitlEnabled(agentId?: string | null): boolean {
  const qc = useAppQueryClient();
  const query = useQuery(
    {
      queryKey: queryKeys.agents.hitlEnabled(agentId),
      queryFn: () =>
        octopSettingsApi
          .hitl(agentId)
          .then((data) => Boolean(data.show_approval_ui))
          .catch(() => false),
    },
    qc,
  );

  return query.data ?? false;
}
