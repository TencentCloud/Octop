import { useQuery } from "@tanstack/react-query";
import { octopSettingsApi } from "../api/modules/settings";
import { useAppQueryClient } from "../query/queryClient";
import { queryKeys } from "../query/queryKeys";

export function useServerCapabilities() {
  const qc = useAppQueryClient();
  const query = useQuery(
    {
      queryKey: queryKeys.server.capabilities(),
      staleTime: Infinity,
      queryFn: () =>
        octopSettingsApi
          .capabilities()
          .then((data) => Boolean(data.mobile?.enabled))
          .catch(() => false),
    },
    qc,
  );

  return {
    mobileEnabled: query.data ?? false,
    loading: query.isLoading,
  };
}
