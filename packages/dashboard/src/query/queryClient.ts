import { useContext } from "react";
import { QueryClient, QueryClientContext } from "@tanstack/react-query";

export function createAppQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        retry: false,
        refetchOnWindowFocus: false,
      },
    },
  });
}

export const queryClient = createAppQueryClient();

/**
 * Resolve the nearest QueryClientProvider client, falling back to the app
 * singleton when a hook is rendered standalone in a unit test.
 */
export function useAppQueryClient(): QueryClient {
  return useContext(QueryClientContext) ?? queryClient;
}
