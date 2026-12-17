import { useEffect } from "react";
import { connectorsApi } from "../../../api/modules/connectors";
import { providerApi } from "../../../api/modules/provider";
import { preferencesApi } from "../../../api/modules/preferences";
import {
  knowledgeBasesApi,
  type KnowledgeBase,
  type KnowledgeCapability,
} from "../../../api/modules/knowledgeBases";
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

export function useComposerResourceEffects(outer: Record<string, any>) {
  useEffect(() => {
    if (outer.agentsLoading) return;
    if (outer.teamHost) {
      outer.connectorCatalogRef.current = null;
      outer.setSelectedConnectors([]);
      outer.setChatConnectors([]);
      return;
    }
    let cancelled = false;
    const agentKey = outer.resolvedAgentId ?? null;
    const applyConnectorOptions = (options: ChatConnectorOption[]) => {
      outer.connectorCatalogRef.current = { agentId: agentKey, options };
      outer.setConnectorCatalog((current: any) =>
        current && current.agentId === agentKey && current.ready
          ? current
          : { agentId: agentKey, ready: true },
      );
      outer.setChatConnectors((current: any) =>
        current === options ? current : options,
      );
      const allowed = new Set(options.map((o) => o.mcp_server_name));
      const defaults = withDefaultOpenKnowledgeBases(
        options.filter((o) => o.default_open).map((o) => o.mcp_server_name),
        outer.expertMcpServers ?? [],
      );
      const ignoreSaved =
        outer.isNewSession ||
        outer.sessionSourceRef.current.promotedThreadId !== null;
      outer.setSelectedConnectors((prev: any) => {
        const next = resolveInitialConnectors({
          prev,
          saved: outer.resolvedAgentId
            ? loadSavedConnectors(outer.resolvedAgentId)
            : [],
          hasSaved: outer.resolvedAgentId
            ? hasSavedConnectors(outer.resolvedAgentId)
            : false,
          defaults,
          allowed,
          // Untouched selection is not a user choice. A refresh resolves
          // once before the expert row exists; that partial result must
          // not block expert / default-open picks when they arrive.
          ignorePrev: !outer.composerTouchedRef.current,
          ignoreSaved,
          preferPrev: outer.composerTouchedRef.current,
        });
        return outer.sameIds(prev, next) ? prev : next;
      });
    };
    // Keep the chips that are already on screen. A new chat or a later
    // expert default updates the selection in place while the list refreshes.
    const cachedConnectors = outer.connectorCatalogRef.current;
    if (cachedConnectors && cachedConnectors.agentId === agentKey) {
      applyConnectorOptions(cachedConnectors.options);
    }
    const loadConnectors = () => {
      void connectorsApi
        .listInstances(outer.remoteBridge ? outer.resolvedAgentId : undefined)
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
                !outer.remoteBridge &&
                outer.currentUserId !== null &&
                i.owner_user_id !== outer.currentUserId
                  ? `${i.display_name} · ${
                      i.owner_display_name ||
                      i.owner_username ||
                      i.owner_user_id
                    }`
                  : i.display_name,
              kind: i.kind,
              avatar_icon: i.avatar_icon,
              avatar_url: i.avatar_url,
              default_open: outer.remoteBridge
                ? i.default_open === true
                : i.default_open === true &&
                  i.owner_user_id === outer.currentUserId,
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
    outer.resolvedAgentId,
    outer.currentUserId,
    outer.isNewSession,
    outer.expertMcpKey,
    outer.teamHost,
    outer.remoteBridge,
    outer.agentsLoading,
  ]);

  useEffect(() => {
    if (outer.agentsLoading) return;
    if (outer.teamHost) {
      outer.knowledgeCatalogRef.current = null;
      outer.setSelectedKnowledgeBaseIds([]);
      outer.setChatKnowledgeBases(undefined);
      return;
    }
    let cancelled = false;
    const pendingId = peekPendingAttachKnowledgeBaseId();
    const agentKey = outer.resolvedAgentId ?? null;
    const applyKnowledgeBases = (
      bases: KnowledgeBase[],
      consumePending: boolean,
    ) => {
      outer.knowledgeCatalogRef.current = { agentId: agentKey, bases };
      outer.setChatKnowledgeBases((current: any) =>
        current === bases ? current : bases,
      );
      const ownedDefaults = bases
        .filter(
          (base) =>
            base.default_open &&
            outer.currentUserId != null &&
            base.owner_user_id === outer.currentUserId,
        )
        .map((base) => base.id);
      const allowed = new Set(bases.map((base) => base.id));
      // Peer owner_user_id rarely matches local user id — for remote
      // experts, treat default_open flags on the peer list as usable.
      const bridgeDefaults = outer.remoteBridge
        ? bases.filter((base) => base.default_open).map((base) => base.id)
        : ownedDefaults;
      const defaults = withDefaultOpenKnowledgeBases(
        bridgeDefaults,
        (outer.expertKnowledgeBaseIds ?? []).filter((id: any) =>
          allowed.has(id),
        ),
      );
      const ignoreSaved =
        outer.isNewSession ||
        outer.sessionSourceRef.current.promotedThreadId !== null;
      outer.setSelectedKnowledgeBaseIds((previous: any) => {
        const base = resolveInitialConnectors({
          // resolver is selection-generic (string ids)
          prev: previous,
          saved: outer.resolvedAgentId
            ? loadSavedKnowledgeBaseIds(outer.resolvedAgentId)
            : [],
          hasSaved: outer.resolvedAgentId
            ? hasSavedKnowledgeBaseIds(outer.resolvedAgentId)
            : false,
          defaults,
          allowed,
          ignorePrev: !outer.composerTouchedRef.current,
          ignoreSaved,
          preferPrev: outer.composerTouchedRef.current,
        });
        const next =
          pendingId && allowed.has(pendingId) && !base.includes(pendingId)
            ? [...base, pendingId]
            : base;
        return outer.sameIds(previous, next) ? previous : next;
      });
      if (consumePending && pendingId) consumePendingAttachKnowledgeBaseId();
    };
    // Same expert: recompute chips from the list already on screen so a new
    // chat or a refreshed default does not blank the picker while the
    // request is in flight.
    const cachedKnowledge = outer.knowledgeCatalogRef.current;
    if (cachedKnowledge && cachedKnowledge.agentId === agentKey) {
      applyKnowledgeBases(cachedKnowledge.bases, false);
    }

    const loadCapability = (): Promise<KnowledgeCapability> =>
      knowledgeBasesApi.getCapability(outer.resolvedAgentId);
    const loadBases = (): Promise<KnowledgeBase[]> =>
      knowledgeBasesApi.list(outer.resolvedAgentId);

    void loadCapability()
      .then((capability) => {
        if (cancelled) return;
        if (!capability.usable) {
          if (pendingId) consumePendingAttachKnowledgeBaseId();
          outer.knowledgeCatalogRef.current = null;
          outer.setChatKnowledgeBases(undefined);
          outer.setSelectedKnowledgeBaseIds([]);
          return;
        }
        return loadBases().then((bases) => {
          if (cancelled) return;
          applyKnowledgeBases(bases, true);
        });
      })
      .catch(() => {
        if (cancelled) return;
        if (outer.knowledgeCatalogRef.current?.agentId !== agentKey) {
          outer.setChatKnowledgeBases(undefined);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [
    outer.resolvedAgentId,
    outer.currentUserId,
    outer.isNewSession,
    outer.expertKbKey,
    outer.teamHost,
    outer.remoteBridge,
    outer.agentsLoading,
  ]);

  useEffect(() => {
    let cancelled = false;
    let latestRequest = 0;
    outer.setModelCatalog(null);
    const loadModels = () => {
      const request = ++latestRequest;
      void providerApi
        .listResolvedModels(outer.resolvedAgentId)
        .then((data) => {
          if (!cancelled && request === latestRequest) {
            outer.setModelCatalog({
              agentId: outer.resolvedAgentId,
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
  }, [outer.resolvedAgentId]);

  useEffect(() => {
    let cancelled = false;
    void preferencesApi
      .get()
      .then((preferences) => {
        if (cancelled) return;
        outer.setPreferredModel(preferences.preferred_model || null);
        outer.setModelReasoning(preferences.model_reasoning || {});
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadActiveModel = () => {
      void providerApi
        .getActiveModel(outer.resolvedAgentId)
        .then((active) => {
          if (!cancelled) outer.setActiveModelRef(activeModelToRef(active));
        })
        .catch(() => {
          if (!cancelled) outer.setActiveModelRef(null);
        });
    };
    loadActiveModel();
    const onFocus = () => loadActiveModel();
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
    };
  }, [outer.resolvedAgentId]);
}
