import {
  useEffect,
  useEffectEvent,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { useAppQueryClient } from "@/query/queryClient";
import { queryKeys } from "@/query/queryKeys";
import { connectorsApi } from "@/api/modules/connectors";
import { providerApi } from "@/api/modules/provider";
import {
  preferencesApi,
  type UserPreferences,
} from "@/api/modules/preferences";
import { useKnowledgeCatalog } from "@/hooks/useKnowledgeCatalog";
import { isBridgeAgentId } from "@/utils/remoteExpert";
import { ApiResponseError } from "@/api/responseError";
import { type KnowledgeBase } from "@/api/modules/knowledgeBases";
import type { ResolvedModel } from "@/api/types";
import { CONNECTORS_CHANGED_EVENT } from "../../Agent/Connectors/customMcpUtils";
import { activeModelToRef } from "./useChatContextWindow";
import {
  hasSavedConnectors,
  loadSavedConnectors,
  hasSavedKnowledgeBaseIds,
  loadSavedKnowledgeBaseIds,
} from "../utils/chatStorage";
import { resolveInitialConnectors } from "../utils/resolveInitialConnectors";
import {
  consumePendingAttachKnowledgeBaseId,
  peekPendingAttachKnowledgeBaseId,
} from "../utils/pendingAttachKnowledgeBase";
import { withDefaultOpenKnowledgeBases } from "../utils/withDefaultOpenKnowledgeBases";
import type { ChatConnectorOption } from "./useChatComposerResources";

export interface UseComposerResourceEffectsParams {
  agentsLoading: boolean;
  composerTouchedRef: MutableRefObject<boolean>;
  connectorCatalogRef: MutableRefObject<{
    agentId: string | null;
    options: ChatConnectorOption[];
  } | null>;
  currentUserId: number | null;
  expertKbKey: string;
  expertKnowledgeBaseIds: string[] | undefined;
  expertMcpKey: string;
  expertMcpServers: string[] | undefined;
  isNewSession: boolean;
  remoteBridge: boolean;
  resolvedAgentId: string | null | undefined;
  sameIds: (left: string[], right: string[]) => boolean;
  sessionSourceRef: MutableRefObject<{
    agentId: string | null | undefined;
    isNew: boolean;
    promotedThreadId: string | null;
  }>;
  setActiveModelRef: Dispatch<SetStateAction<string | null>>;
  setChatConnectors: Dispatch<SetStateAction<ChatConnectorOption[]>>;
  setChatKnowledgeBases: Dispatch<SetStateAction<KnowledgeBase[] | undefined>>;
  setConnectorCatalog: Dispatch<
    SetStateAction<{
      agentId: string | null | undefined;
      ready: boolean;
    } | null>
  >;
  setModelCatalog: Dispatch<
    SetStateAction<{
      agentId: string | null | undefined;
      models: ResolvedModel[];
    } | null>
  >;
  setModelReasoning: Dispatch<
    SetStateAction<NonNullable<UserPreferences["model_reasoning"]>>
  >;
  setPreferredModel: Dispatch<SetStateAction<string | null>>;
  setSelectedConnectors: Dispatch<SetStateAction<string[]>>;
  setSelectedKnowledgeBaseIds: Dispatch<SetStateAction<string[]>>;
  teamHost: boolean;
}

export function useComposerResourceEffects({
  agentsLoading,
  composerTouchedRef,
  connectorCatalogRef,
  currentUserId,
  expertKbKey,
  expertKnowledgeBaseIds,
  expertMcpKey,
  expertMcpServers,
  isNewSession,
  remoteBridge,
  resolvedAgentId,
  sameIds,
  sessionSourceRef,
  setActiveModelRef,
  setChatConnectors,
  setChatKnowledgeBases,
  setConnectorCatalog,
  setModelCatalog,
  setModelReasoning,
  setPreferredModel,
  setSelectedConnectors,
  setSelectedKnowledgeBaseIds,
  teamHost,
}: UseComposerResourceEffectsParams) {
  const applyConnectorOptions = useEffectEvent(
    (options: ChatConnectorOption[]) => {
      const agentKey = resolvedAgentId ?? null;
      connectorCatalogRef.current = { agentId: agentKey, options };
      setConnectorCatalog((current) =>
        current && current.agentId === agentKey && current.ready
          ? current
          : { agentId: agentKey, ready: true },
      );
      setChatConnectors((current) => (current === options ? current : options));
      const allowed = new Set(options.map((o) => o.mcp_server_name));
      const defaults = withDefaultOpenKnowledgeBases(
        options.filter((o) => o.default_open).map((o) => o.mcp_server_name),
        expertMcpServers ?? [],
      );
      const ignoreSaved =
        isNewSession || sessionSourceRef.current.promotedThreadId !== null;
      setSelectedConnectors((prev) => {
        const next = resolveInitialConnectors({
          prev,
          saved: resolvedAgentId ? loadSavedConnectors(resolvedAgentId) : [],
          hasSaved: resolvedAgentId
            ? hasSavedConnectors(resolvedAgentId)
            : false,
          defaults,
          allowed,
          // Untouched selection is not a user choice. A refresh resolves
          // once before the expert row exists; that partial result must
          // not block expert / default-open picks when they arrive.
          ignorePrev: !composerTouchedRef.current,
          ignoreSaved,
          preferPrev: composerTouchedRef.current,
        });
        return sameIds(prev, next) ? prev : next;
      });
    },
  );

  useEffect(() => {
    if (agentsLoading) return;
    if (teamHost) {
      connectorCatalogRef.current = null;
      setSelectedConnectors([]);
      setChatConnectors([]);
      return;
    }
    let cancelled = false;
    const agentKey = resolvedAgentId ?? null;
    // Keep the chips that are already on screen. A new chat or a later
    // expert default updates the selection in place while the list refreshes.
    const cachedConnectors = connectorCatalogRef.current;
    if (cachedConnectors && cachedConnectors.agentId === agentKey) {
      applyConnectorOptions(cachedConnectors.options);
    }
    const loadConnectors = () => {
      void connectorsApi
        .listInstances(remoteBridge ? resolvedAgentId : undefined)
        .then((instances) => {
          if (cancelled) return;
          const options = (instances ?? [])
            .filter(
              (i) =>
                i.status === "active" &&
                i.has_credentials &&
                i.usable !== false,
            )
            .map((i) => ({
              mcp_server_name: i.mcp_server_name,
              label:
                !remoteBridge &&
                currentUserId !== null &&
                i.owner_user_id !== currentUserId
                  ? `${i.display_name} · ${
                      i.owner_display_name ||
                      i.owner_username ||
                      i.owner_user_id
                    }`
                  : i.display_name,
              kind: i.kind,
              avatar_icon: i.avatar_icon,
              avatar_url: i.avatar_url,
              default_open: remoteBridge
                ? i.default_open === true
                : i.default_open === true && i.owner_user_id === currentUserId,
            }));
          applyConnectorOptions(options);
        })
        .catch(() => {
          // Leave connectorsReady false on load error so turns omit
          // payload.mcp_servers and fall back to server-side agent defaults.
        });
    };
    loadConnectors();
    const onFocus = () => loadConnectors();
    window.addEventListener("focus", onFocus);
    window.addEventListener(CONNECTORS_CHANGED_EVENT, loadConnectors);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
      window.removeEventListener(CONNECTORS_CHANGED_EVENT, loadConnectors);
    };
  }, [
    agentsLoading,
    connectorCatalogRef,
    currentUserId,
    expertMcpKey,
    isNewSession,
    remoteBridge,
    resolvedAgentId,
    setChatConnectors,
    setSelectedConnectors,
    teamHost,
  ]);

  // Local experts share the same catalog as the knowledge page. Only a
  // bridge hop targets another server and needs its own cache and header.
  const { capability, bases: catalog } = useKnowledgeCatalog(
    currentUserId,
    remoteBridge || isBridgeAgentId(resolvedAgentId)
      ? (resolvedAgentId ?? undefined)
      : undefined,
    !agentsLoading && !teamHost,
  );
  const forbidden = [capability.error, catalog.error].some(
    (error) => error instanceof ApiResponseError && error.status === 403,
  );
  const applyKnowledgeBases = useEffectEvent((bases: KnowledgeBase[]) => {
    const pendingId = peekPendingAttachKnowledgeBaseId();
    setChatKnowledgeBases((current) => (current === bases ? current : bases));
    const ownedDefaults = bases
      .filter(
        (base) =>
          base.default_open &&
          currentUserId != null &&
          base.owner_user_id === currentUserId,
      )
      .map((base) => base.id);
    const allowed = new Set(bases.map((base) => base.id));
    // Peer owner_user_id rarely matches local user id — for remote
    // experts, treat default_open flags on the peer list as usable.
    const bridgeDefaults = remoteBridge
      ? bases.filter((base) => base.default_open).map((base) => base.id)
      : ownedDefaults;
    const defaults = withDefaultOpenKnowledgeBases(
      bridgeDefaults,
      (expertKnowledgeBaseIds ?? []).filter((id) => allowed.has(id)),
    );
    const ignoreSaved =
      isNewSession || sessionSourceRef.current.promotedThreadId !== null;
    setSelectedKnowledgeBaseIds((previous) => {
      const base = resolveInitialConnectors({
        // resolver is selection-generic (string ids)
        prev: previous,
        saved: resolvedAgentId
          ? loadSavedKnowledgeBaseIds(resolvedAgentId)
          : [],
        hasSaved: resolvedAgentId
          ? hasSavedKnowledgeBaseIds(resolvedAgentId)
          : false,
        defaults,
        allowed,
        ignorePrev: !composerTouchedRef.current,
        ignoreSaved,
        preferPrev: composerTouchedRef.current,
      });
      const next =
        pendingId && allowed.has(pendingId) && !base.includes(pendingId)
          ? [...base, pendingId]
          : base;
      return sameIds(previous, next) ? previous : next;
    });
    if (pendingId) consumePendingAttachKnowledgeBaseId();
  });

  useEffect(() => {
    if (agentsLoading) return;
    if (teamHost || forbidden || capability.data?.usable === false) {
      if (!teamHost) consumePendingAttachKnowledgeBaseId();
      setSelectedKnowledgeBaseIds([]);
      setChatKnowledgeBases(undefined);
      return;
    }
    const bases = catalog.data;
    if (!capability.data?.usable || !bases) return;
    applyKnowledgeBases(bases);
  }, [
    agentsLoading,
    capability.data?.usable,
    catalog.data,
    currentUserId,
    expertKbKey,
    forbidden,
    isNewSession,
    remoteBridge,
    resolvedAgentId,
    setChatKnowledgeBases,
    setSelectedKnowledgeBaseIds,
    teamHost,
  ]);

  useEffect(() => {
    let cancelled = false;
    let latestRequest = 0;
    setModelCatalog(null);
    const loadModels = () => {
      const request = ++latestRequest;
      void providerApi
        .listResolvedModels(resolvedAgentId)
        .then((data) => {
          if (!cancelled && request === latestRequest) {
            setModelCatalog({
              agentId: resolvedAgentId,
              models: data,
            });
          }
        })
        // An unavailable catalog is not proof that a saved model was disabled.
        .catch(() => undefined);
    };
    loadModels();
    const onFocus = () => loadModels();
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
    };
  }, [resolvedAgentId, setModelCatalog]);

  const qc = useAppQueryClient();
  const preferencesQuery = useQuery(
    {
      queryKey: queryKeys.preferences.current(),
      queryFn: () => preferencesApi.get(),
    },
    qc,
  );
  useEffect(() => {
    const preferences = preferencesQuery.data;
    if (!preferences) return;
    setPreferredModel(preferences.preferred_model || null);
    setModelReasoning(preferences.model_reasoning || {});
  }, [preferencesQuery.data, setModelReasoning, setPreferredModel]);

  useEffect(() => {
    let cancelled = false;
    const loadActiveModel = () => {
      void providerApi
        .getActiveModel(resolvedAgentId)
        .then((active) => {
          if (!cancelled) setActiveModelRef(activeModelToRef(active));
        })
        .catch(() => {
          if (!cancelled) setActiveModelRef(null);
        });
    };
    loadActiveModel();
    const onFocus = () => loadActiveModel();
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
    };
  }, [resolvedAgentId, setActiveModelRef]);
}
