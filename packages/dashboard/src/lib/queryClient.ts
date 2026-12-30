import { QueryClient, QueryClientContext } from "@tanstack/react-query";
import { useContext, useState } from "react";
import { queryClient } from "@/query/queryClient";

function createClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false },
    },
  });
}

export const appQueryClient = queryClient;

/** Standalone panels without the app provider get a private cache per mount. */
export function useAppQueryClient() {
  const provided = useContext(QueryClientContext);
  const [client] = useState(() => provided ?? createClient());
  return provided ?? client;
}

type UserId = number | null;
export const knowledgeQueryKeys = {
  capability: (user: UserId, bridge?: string) =>
    ["knowledge", user, "capability", bridge] as const,
  bases: (user: UserId, bridge?: string) =>
    ["knowledge", user, "bases", bridge] as const,
  graph: (user: UserId, kbId: string | null) =>
    ["knowledge", user, "graph", kbId] as const,
};
