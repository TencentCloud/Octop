import { useQuery } from "@tanstack/react-query";
import { knowledgeBasesApi } from "@/api/modules/knowledgeBases";
import { knowledgeQueryKeys, useAppQueryClient } from "@/lib/queryClient";

export function useKnowledgeCatalog(
  userId: number | null,
  bridge?: string,
  enabled = true,
) {
  const client = useAppQueryClient();
  const options = { enabled, staleTime: 30_000 };
  const capability = useQuery(
    {
      ...options,
      queryKey: knowledgeQueryKeys.capability(userId, bridge),
      queryFn: () => knowledgeBasesApi.getCapability(bridge),
    },
    client,
  );
  const bases = useQuery(
    {
      ...options,
      queryKey: knowledgeQueryKeys.bases(userId, bridge),
      queryFn: () => knowledgeBasesApi.list(bridge),
    },
    client,
  );
  return { client, capability, bases };
}
