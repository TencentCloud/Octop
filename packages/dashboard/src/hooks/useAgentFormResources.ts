import { useQuery } from "@tanstack/react-query";
import { providerApi } from "../api/modules/provider";
import { request } from "../api/request";
import { isAgentResolvableStorageKind } from "../pages/Admin/Storage/useStorageBackends";
import { useAppQueryClient } from "../query/queryClient";
import { queryKeys } from "../query/queryKeys";
import type { ModelPickerOption } from "../utils/modelOptions";
import { isBridgeAgentId } from "../utils/remoteExpert";

export interface AgentStorageBackend {
  id: number;
  name: string;
  kind: string;
  enabled: boolean;
  bucket?: string | null;
}

export interface AgentFormResources {
  models: ModelPickerOption[];
  modelsLoading: boolean;
  backends: AgentStorageBackend[];
  backendsLoading: boolean;
}

const EMPTY_MODELS: ModelPickerOption[] = [];
const EMPTY_BACKENDS: AgentStorageBackend[] = [];

/**
 * Load resolved models + enabled storage backends for agent create/edit drawers.
 * Pass a Bridge shadow ``agentId`` so model lists hop to the peer.
 */
export function useAgentFormResources(
  enabled: boolean,
  agentId?: string | null,
): AgentFormResources {
  const qc = useAppQueryClient();
  const isBridge = isBridgeAgentId(agentId);

  const modelsQuery = useQuery(
    {
      queryKey: queryKeys.models.resolved(agentId),
      enabled,
      queryFn: () =>
        providerApi
          .listResolvedModels(agentId)
          .then((data) => data as ModelPickerOption[])
          .catch(() => EMPTY_MODELS),
    },
    qc,
  );

  // Storage backends are not in the Bridge tunnel allowlist.
  const backendsQuery = useQuery(
    {
      queryKey: ["storage", "backends", "agentForm"],
      enabled: enabled && !isBridge,
      queryFn: () =>
        request<AgentStorageBackend[]>("/storage-backends")
          .then((data) =>
            data.filter(
              (b) => b.enabled && isAgentResolvableStorageKind(b.kind),
            ),
          )
          .catch(() => EMPTY_BACKENDS),
    },
    qc,
  );

  return {
    models: enabled ? (modelsQuery.data ?? EMPTY_MODELS) : EMPTY_MODELS,
    modelsLoading: enabled && modelsQuery.isFetching,
    backends:
      enabled && !isBridge
        ? (backendsQuery.data ?? EMPTY_BACKENDS)
        : EMPTY_BACKENDS,
    backendsLoading: enabled && !isBridge && backendsQuery.isFetching,
  };
}
