import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { message } from "@octop/ui";
import {
  connectorsApi,
  type ConnectorCatalogEntry,
  type ConnectorInstance,
} from "@/api/modules/connectors";
import { useAppQueryClient } from "@/query/queryClient";
import { apiErrorMessage } from "@/utils/apiError";
import { queryKeys } from "@/query/queryKeys";

const EMPTY = {
  catalog: [] as ConnectorCatalogEntry[],
  instances: [] as ConnectorInstance[],
};

export function useConnectorInstances() {
  const { t } = useTranslation();
  const qc = useAppQueryClient();

  const query = useQuery(
    {
      queryKey: queryKeys.connectors.instances(),
      queryFn: async () => {
        try {
          const [cat, inst] = await Promise.all([
            connectorsApi.catalog(),
            connectorsApi.listInstances(),
          ]);
          return { catalog: cat ?? [], instances: inst ?? [] };
        } catch (error) {
          console.error("[Connectors]", error);
          message.error(apiErrorMessage(error, t("connectors.loadFailed"), t));
          throw error;
        }
      },
    },
    qc,
  );

  const refresh = useCallback(async () => {
    await qc.invalidateQueries({ queryKey: queryKeys.connectors.all });
  }, [qc]);

  const data = query.data ?? EMPTY;
  return {
    catalog: data.catalog,
    instances: data.instances,
    loading: query.isFetching,
    refresh,
  };
}
