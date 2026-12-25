import { useCallback, useEffect, useRef, useState } from "react";
import { octopThreadsApi } from "@/api/modules/octopThreads";
import { type KnowledgeBase } from "@/api/modules/knowledgeBases";
import type { ResolvedModel } from "@/api/types";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { useAgent } from "@/context/AgentContext";
import { useAcpSessionModes } from "@/hooks/useAcpSessionModes";
import { isUnattendedSessionMode } from "@/api/modules/acp";
import { saveConnectors, saveKnowledgeBaseIds } from "../utils/chatStorage";
import {
  isPendingThread,
  syncSessionConversationMode,
  syncSessionHitlPolicy,
  syncSessionMode,
  syncSessionModel,
} from "./useSessions";
import { isTeamAgent } from "@/utils/teamAgent";
import * as chatStore from "./chatStore";
import {
  DEFAULT_CONVERSATION_MODE,
  parseConversationMode,
  type ConversationMode,
} from "../utils/conversationMode";
import {
  DEFAULT_HITL_SESSION_POLICY,
  parseHitlSessionPolicy,
  type HitlSessionPolicy,
} from "@/utils/hitlSessionPolicy";
import { useComposerResourceEffects } from "./useComposerResourceEffects";

const EMPTY_MODELS: ResolvedModel[] = [];

export type ChatConnectorOption = {
  mcp_server_name: string;
  label: string;
  kind: string;
  default_open?: boolean;
};

type NewChatDraft = {
  agentId: string | null | undefined;
  modelOverride?: {
    model: string | null;
    mode: "auto" | "enabled" | "disabled";
    effort: string | null;
  };
  conversationMode?: ConversationMode;
  hitlPolicy?: HitlSessionPolicy;
  sessionMode?: string;
};

function sameIds(left: string[], right: string[]): boolean {
  return (
    left.length === right.length &&
    left.every((id, index) => id === right[index])
  );
}

export function useChatComposerResources(
  resolvedAgentId: string | null | undefined,
  activeThreadId?: string | null,
  stickyModel?: string | null,
  stickyReasoningMode?: "auto" | "enabled" | "disabled" | null,
  stickyReasoningEffort?: string | null,
  stickyConversationMode?: ConversationMode | null,
  stickyHitlPolicy?: HitlSessionPolicy | null,
  stickySessionMode?: string | null,
  persistThreadSettings = true,
) {
  const user = useCurrentUser();

  const currentUserId = user?.id ?? null;

  const { agents, loading: agentsLoading } = useAgent((state) => ({
    agents: state.agents,
    loading: state.loading,
  }));

  const expert = agents.find((item) => item.agent_id === resolvedAgentId);

  const expertDefaultMode = parseConversationMode(
    expert?.config?.conversation_mode,
  );

  const expertYolo =
    expert?.kind === "managed" &&
    expert.config?.managed_permission_mode === "yolo";

  const managedRunner =
    expert?.kind === "managed" &&
    typeof expert.config?.managed_runner === "string"
      ? expert.config.managed_runner
      : "";

  const sessionModes = useAcpSessionModes(managedRunner);

  const pinnedSessionMode =
    typeof expert?.config?.managed_session_mode === "string"
      ? expert.config.managed_session_mode.trim()
      : "";

  const teamHost = isTeamAgent(expert);

  const bridgeConnectionId =
    expert?.bridge && expert.bridge_connection_id
      ? expert.bridge_connection_id
      : null;

  const remoteBridge = Boolean(bridgeConnectionId);

  // Peer experts carry the same composer defaults as local ones (mapped onto
  // the shadow row). Team hosts still have no connectors.
  const expertMcpServers = teamHost ? [] : expert?.mcp_servers;

  const expertKnowledgeBaseIds = expert?.knowledge_base_ids;

  const expertDefaultModel = (expert?.default_model || "").trim() || null;

  const expertMcpKey = (expertMcpServers ?? []).join("\0");

  const expertKbKey = (expertKnowledgeBaseIds ?? []).join("\0");

  const isNewSession = !activeThreadId || isPendingThread(activeThreadId);

  const composerTouchedRef = useRef(false);

  const [selectedConnectors, setSelectedConnectors] = useState<string[]>([]);

  const [selectedKnowledgeBaseIds, setSelectedKnowledgeBaseIds] = useState<
    string[]
  >([]);

  const [chatKnowledgeBases, setChatKnowledgeBases] = useState<
    KnowledgeBase[] | undefined
  >(undefined);

  const [chatConnectors, setChatConnectors] = useState<ChatConnectorOption[]>(
    [],
  );

  const knowledgeCatalogRef = useRef<{
    agentId: string | null;
    bases: KnowledgeBase[];
  } | null>(null);

  const connectorCatalogRef = useRef<{
    agentId: string | null;
    options: ChatConnectorOption[];
  } | null>(null);

  const [connectorCatalog, setConnectorCatalog] = useState<{
    agentId: string | null | undefined;
    ready: boolean;
  } | null>(null);

  const connectorsReady =
    !agentsLoading &&
    (teamHost ||
      (connectorCatalog !== null &&
        connectorCatalog.agentId === (resolvedAgentId ?? null) &&
        connectorCatalog.ready));

  const sessionSourceRef = useRef<{
    agentId: string | null | undefined;
    isNew: boolean;
    promotedThreadId: string | null;
  }>({
    agentId: resolvedAgentId,
    isNew: isNewSession,
    promotedThreadId: null,
  });

  const [modelCatalog, setModelCatalog] = useState<{
    agentId: string | null | undefined;
    models: ResolvedModel[];
  } | null>(null);

  const modelsReady =
    modelCatalog !== null && modelCatalog.agentId === resolvedAgentId;

  const availableModels =
    modelCatalog && modelCatalog.agentId === resolvedAgentId
      ? modelCatalog.models
      : EMPTY_MODELS;

  const [activeModelRef, setActiveModelRef] = useState<string | null>(null);

  const [selectedModel, setSelectedModel] = useState<string | null>(null);

  const [preferredModel, setPreferredModel] = useState<string | null>(null);

  const [modelReasoning, setModelReasoning] = useState<
    Record<
      string,
      { mode: "auto" | "enabled" | "disabled"; effort?: string | null }
    >
  >({});

  const [reasoningMode, setReasoningMode] = useState<
    "auto" | "enabled" | "disabled"
  >("auto");

  const [reasoningEffort, setReasoningEffort] = useState<string | null>(null);

  const [conversationMode, setConversationMode] = useState<ConversationMode>(
    DEFAULT_CONVERSATION_MODE,
  );

  const [hitlPolicy, setHitlPolicy] = useState<HitlSessionPolicy>(
    DEFAULT_HITL_SESSION_POLICY,
  );

  const [sessionMode, setSessionMode] = useState("");

  const [conversationOverrides, setConversationOverrides] = useState<
    Record<
      string,
      {
        model: string | null;
        mode: "auto" | "enabled" | "disabled";
        effort: string | null;
      }
    >
  >({});

  const [newChatDraft, setNewChatDraft] = useState<NewChatDraft | null>(null);

  const updateNewChatDraft = useCallback(
    (patch: Partial<Omit<NewChatDraft, "agentId">>) => {
      setNewChatDraft((current) => ({
        ...(current && current.agentId === resolvedAgentId ? current : {}),
        agentId: resolvedAgentId,
        ...patch,
      }));
    },
    [resolvedAgentId],
  );

  useEffect(() => {
    composerTouchedRef.current = false;
    knowledgeCatalogRef.current = null;
    connectorCatalogRef.current = null;
    setConnectorCatalog(null);
    setNewChatDraft(null);
    // Selections are remembered per expert (localStorage below); never carry
    // the previous expert's catalog or in-memory selection across the switch.
    setSelectedKnowledgeBaseIds([]);
    setSelectedConnectors([]);
    setChatKnowledgeBases(undefined);
    setChatConnectors([]);
  }, [resolvedAgentId]);

  useEffect(() => {
    if (activeThreadId) setNewChatDraft(null);
  }, [activeThreadId]);

  useEffect(() => {
    const prev = sessionSourceRef.current;
    if (prev.agentId !== resolvedAgentId) {
      sessionSourceRef.current = {
        agentId: resolvedAgentId,
        isNew: isNewSession,
        promotedThreadId: null,
      };
      composerTouchedRef.current = false;
    } else if (isNewSession) {
      // Entering a fresh blank chat from an existing thread resets touched
      // state. Promoting null -> __pending__ -> thr_new stays within the same
      // new chat and must keep the user's MCP / knowledge-base selections.
      if (!prev.isNew && !activeThreadId) {
        composerTouchedRef.current = false;
      }
      sessionSourceRef.current = {
        agentId: resolvedAgentId,
        isNew: true,
        promotedThreadId: null,
      };
    } else if (prev.isNew && activeThreadId) {
      // Sending the first turn promotes a new chat (null / __pending__) into a
      // real thread id. Keep the new chat's applied expert defaults instead of
      // reverting to stale per-agent localStorage on turn 2.
      sessionSourceRef.current = {
        agentId: resolvedAgentId,
        isNew: false,
        promotedThreadId: activeThreadId,
      };
    } else if (prev.promotedThreadId !== activeThreadId) {
      sessionSourceRef.current = {
        agentId: resolvedAgentId,
        isNew: false,
        promotedThreadId: null,
      };
    }
  }, [resolvedAgentId, activeThreadId, isNewSession]);

  const activeDraft =
    !activeThreadId && newChatDraft && newChatDraft.agentId === resolvedAgentId
      ? newChatDraft
      : undefined;

  const localOverride = activeThreadId
    ? conversationOverrides[activeThreadId]
    : activeDraft?.modelOverride;

  // The chat picker shows an explicit choice only: this thread's override, or
  // the expert's default model. Account preferred model is an auto-route
  // priority on the server and stays unselected here (Auto).
  useEffect(() => {
    setSelectedModel(
      localOverride
        ? localOverride.model
        : stickyModel || expertDefaultModel || null,
    );
  }, [
    resolvedAgentId,
    activeThreadId,
    stickyModel,
    expertDefaultModel,
    localOverride,
  ]);

  useEffect(() => {
    const defaults = selectedModel ? modelReasoning[selectedModel] : undefined;
    const capability = availableModels.find(
      (model) => `${model.provider_name}/${model.model}` === selectedModel,
    )?.reasoning_config;
    setReasoningMode(
      localOverride
        ? localOverride.mode
        : stickyReasoningMode ||
            defaults?.mode ||
            capability?.default_mode ||
            "auto",
    );
    setReasoningEffort(
      localOverride
        ? localOverride.effort
        : stickyReasoningEffort ||
            defaults?.effort ||
            capability?.default_effort ||
            null,
    );
  }, [
    activeThreadId,
    selectedModel,
    stickyReasoningMode,
    stickyReasoningEffort,
    modelReasoning,
    availableModels,
    localOverride,
  ]);

  useEffect(() => {
    if (!activeThreadId) {
      setConversationMode(activeDraft?.conversationMode ?? expertDefaultMode);
      return;
    }
    if (stickyConversationMode) {
      setConversationMode(parseConversationMode(stickyConversationMode));
      return;
    }
    setConversationMode(
      isNewSession ? expertDefaultMode : DEFAULT_CONVERSATION_MODE,
    );
  }, [
    isNewSession,
    stickyConversationMode,
    activeThreadId,
    expertDefaultMode,
    activeDraft?.conversationMode,
  ]);

  useEffect(() => {
    const defaultNewHitl: HitlSessionPolicy = expertYolo
      ? { mode: "allow_all" }
      : DEFAULT_HITL_SESSION_POLICY;
    if (!activeThreadId) {
      setHitlPolicy(activeDraft?.hitlPolicy ?? defaultNewHitl);
      return;
    }
    if (stickyHitlPolicy) {
      setHitlPolicy(parseHitlSessionPolicy(stickyHitlPolicy));
      return;
    }
    setHitlPolicy(isNewSession ? defaultNewHitl : DEFAULT_HITL_SESSION_POLICY);
  }, [
    isNewSession,
    stickyHitlPolicy,
    activeThreadId,
    expertYolo,
    activeDraft?.hitlPolicy,
  ]);

  const expertSessionMode =
    pinnedSessionMode ||
    (expertYolo
      ? (sessionModes.find((mode) => isUnattendedSessionMode(mode.id))?.id ??
        "")
      : "") ||
    sessionModes[0]?.id ||
    "";

  useEffect(() => {
    if (expert?.kind !== "managed") {
      setSessionMode("");
      return;
    }
    if (!activeThreadId) {
      setSessionMode(activeDraft?.sessionMode || expertSessionMode);
      return;
    }
    const sticky = stickySessionMode ? stickySessionMode.trim() : "";
    setSessionMode(sticky || expertSessionMode);
  }, [
    expert?.kind,
    stickySessionMode,
    activeThreadId,
    expertSessionMode,
    activeDraft?.sessionMode,
  ]);

  useComposerResourceEffects({
    agentsLoading,
    composerTouchedRef,
    connectorCatalogRef,
    currentUserId,
    expertKbKey,
    expertKnowledgeBaseIds,
    expertMcpKey,
    expertMcpServers,
    isNewSession,
    knowledgeCatalogRef,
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
  });

  const handleConnectorsChange = useCallback(
    (names: string[]) => {
      if (teamHost) {
        setSelectedConnectors([]);
        return;
      }
      composerTouchedRef.current = true;
      setConnectorCatalog({ agentId: resolvedAgentId ?? null, ready: true });
      setSelectedConnectors(names);
      if (resolvedAgentId) saveConnectors(resolvedAgentId, names);
    },
    [resolvedAgentId, teamHost],
  );

  const handleKnowledgeBaseIdsChange = useCallback(
    (ids: string[]) => {
      if (teamHost) {
        setSelectedKnowledgeBaseIds([]);
        return;
      }
      composerTouchedRef.current = true;
      setSelectedKnowledgeBaseIds(ids);
      if (resolvedAgentId) saveKnowledgeBaseIds(resolvedAgentId, ids);
    },
    [resolvedAgentId, teamHost],
  );

  const handleModelChange = useCallback(
    (model: string | null) => {
      setSelectedModel(model);
      const defaults = model ? modelReasoning[model] : undefined;
      const capability = availableModels.find(
        (item) => `${item.provider_name}/${item.model}` === model,
      )?.reasoning_config;
      const nextMode = defaults?.mode || capability?.default_mode || "auto";
      const nextEffort = defaults?.effort || capability?.default_effort || null;
      setReasoningMode(nextMode);
      setReasoningEffort(nextEffort);
      if (activeThreadId) {
        setConversationOverrides((current) => ({
          ...current,
          [activeThreadId]: {
            model,
            mode: nextMode,
            effort: nextEffort,
          },
        }));
        syncSessionModel(activeThreadId, model, nextMode, nextEffort);
      } else {
        updateNewChatDraft({
          modelOverride: {
            model,
            mode: nextMode,
            effort: nextEffort,
          },
        });
      }
      if (
        persistThreadSettings &&
        resolvedAgentId &&
        activeThreadId &&
        !isPendingThread(activeThreadId)
      ) {
        void octopThreadsApi.patch(resolvedAgentId, activeThreadId, {
          model_ref: model,
          reasoning_mode: nextMode,
          reasoning_effort: nextEffort,
        });
      }
    },
    [
      activeThreadId,
      availableModels,
      modelReasoning,
      persistThreadSettings,
      resolvedAgentId,
      updateNewChatDraft,
    ],
  );

  // Clear a saved thread override that this catalog no longer contains, and
  // persist Auto so reopening the thread cannot restore that disabled model.
  // The expert's own default stays selected even when the viewer's catalog
  // omits it — shared and peer experts must still show that default.
  useEffect(() => {
    if (!modelsReady) return;
    const override = localOverride ? localOverride.model : stickyModel || null;
    if (
      override &&
      override !== expertDefaultModel &&
      !availableModels.some(
        (item) => `${item.provider_name}/${item.model}` === override,
      )
    ) {
      handleModelChange(null);
    }
  }, [
    activeThreadId,
    stickyModel,
    expertDefaultModel,
    localOverride,
    availableModels,
    modelsReady,
    handleModelChange,
  ]);

  const handleReasoningChange = useCallback(
    (mode: "auto" | "enabled" | "disabled", effort: string | null) => {
      setReasoningMode(mode);
      setReasoningEffort(effort);
      if (activeThreadId) {
        setConversationOverrides((current) => ({
          ...current,
          [activeThreadId]: {
            model: selectedModel,
            mode,
            effort,
          },
        }));
        syncSessionModel(activeThreadId, selectedModel, mode, effort);
      } else {
        updateNewChatDraft({
          modelOverride: {
            model: selectedModel,
            mode,
            effort,
          },
        });
      }
      if (
        persistThreadSettings &&
        resolvedAgentId &&
        activeThreadId &&
        !isPendingThread(activeThreadId)
      ) {
        void octopThreadsApi.patch(resolvedAgentId, activeThreadId, {
          reasoning_mode: mode,
          reasoning_effort: effort,
        });
      }
    },
    [
      activeThreadId,
      persistThreadSettings,
      resolvedAgentId,
      selectedModel,
      updateNewChatDraft,
    ],
  );

  const handleConversationModeChange = useCallback(
    (mode: ConversationMode, options?: { persist?: boolean }) => {
      setConversationMode(mode);
      if (activeThreadId) {
        syncSessionConversationMode(
          activeThreadId,
          mode,
          chatStore.getSnapshot(activeThreadId).pendingPlanPath,
        );
      } else {
        updateNewChatDraft({ conversationMode: mode });
      }
      if (
        persistThreadSettings &&
        (options?.persist ?? true) &&
        resolvedAgentId &&
        activeThreadId &&
        !isPendingThread(activeThreadId)
      ) {
        void octopThreadsApi.patch(resolvedAgentId, activeThreadId, {
          conversation_mode: mode,
        });
      }
    },
    [
      activeThreadId,
      persistThreadSettings,
      resolvedAgentId,
      updateNewChatDraft,
    ],
  );

  const handleHitlPolicyChange = useCallback(
    (policy: HitlSessionPolicy, options?: { persist?: boolean }) => {
      const next = parseHitlSessionPolicy(policy);
      setHitlPolicy(next);
      if (activeThreadId) {
        syncSessionHitlPolicy(activeThreadId, next);
      } else {
        updateNewChatDraft({ hitlPolicy: next });
      }
      if (
        persistThreadSettings &&
        (options?.persist ?? true) &&
        resolvedAgentId &&
        activeThreadId &&
        !isPendingThread(activeThreadId)
      ) {
        void octopThreadsApi.patch(resolvedAgentId, activeThreadId, {
          hitl_policy: next,
        });
      }
    },
    [
      activeThreadId,
      persistThreadSettings,
      resolvedAgentId,
      updateNewChatDraft,
    ],
  );

  const handleSessionModeChange = useCallback(
    (modeId: string) => {
      const next = modeId.trim();
      if (!next) return;
      setSessionMode(next);
      if (activeThreadId) {
        syncSessionMode(activeThreadId, next);
      } else {
        updateNewChatDraft({ sessionMode: next });
      }
      if (
        persistThreadSettings &&
        resolvedAgentId &&
        activeThreadId &&
        !isPendingThread(activeThreadId)
      ) {
        void octopThreadsApi.patch(resolvedAgentId, activeThreadId, {
          session_mode: next,
        });
      }
    },
    [
      activeThreadId,
      persistThreadSettings,
      resolvedAgentId,
      updateNewChatDraft,
    ],
  );

  return {
    selectedModel,
    setSelectedModel: handleModelChange,
    reasoningMode,
    reasoningEffort,
    modelReasoning,
    setModelReasoning,
    handleReasoningChange,
    conversationMode,
    handleConversationModeChange,
    hitlPolicy,
    handleHitlPolicyChange,
    sessionModes,
    sessionMode,
    handleSessionModeChange,
    selectedConnectors,
    connectorsReady,
    selectedKnowledgeBaseIds,
    chatConnectors,
    chatKnowledgeBases,
    availableModels,
    modelsReady,
    activeModelRef,
    preferredModel,
    handleConnectorsChange,
    handleKnowledgeBaseIdsChange,
  };
}
