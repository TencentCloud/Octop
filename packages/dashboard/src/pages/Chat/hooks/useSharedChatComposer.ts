import { useProjectShell } from "@/layouts/ProjectWorkspaceLayout/projectShellContext";
import { useComposerAutoFocus } from "./useComposerAutoFocus";
import type { ChatPageViewProps } from "../ChatPageView";

function clearPrefillRef(ref: { current: string }) {
  ref.current = "";
}

export function useSharedChatComposer(outer: ChatPageViewProps) {
  const projectShell = useProjectShell();
  const showBridgeBar = Boolean(
    outer.activeAgent?.bridge && outer.resolvedAgentId,
  );
  const showWorkspacePicker = Boolean(
    outer.isProjectLayout && (outer.isProjectRuntime || !outer.resolvedAgentId),
  );
  const activeWorkspace =
    (outer.projectWorkspaces ?? []).find(
      (w) => w.workspace_id === outer.effectiveWorkspaceId,
    ) ??
    projectShell?.activeWorkspace ??
    null;

  const isComposerDisabled =
    !outer.agentChatReady ||
    outer.noAgents ||
    outer.memoryMaintBlocking ||
    outer.scheduledLocksInput ||
    (!outer.isManagedChat &&
      (!outer.modelsReady || outer.availableModels.length === 0));

  useComposerAutoFocus({
    chatInputRef: outer.chatInputRef,
    agentId: outer.resolvedAgentId,
    threadId: outer.activeThreadId,
    disabled: isComposerDisabled,
    isMobile: outer.isMobile,
  });

  const sharedComposerProps = {
    ref: outer.chatInputRef,
    onSend: outer.wrappedHandleSend,
    onQueue: outer.enqueueUnlessSharedBusy,
    queuedItems: outer.displayQueuedItems,
    onRemoveQueued: outer.removeQueued,
    onReclaimQueued: outer.reclaimQueued,
    onReorderQueued: outer.reorderQueued,
    onSteer: outer.handleSteer,
    onSteerQueued: outer.handleSteerQueued,
    onCancel: outer.cancelStream,
    onNewChat: outer.handleNewChat,
    isStreaming: outer.isStreaming,
    holdSend: outer.membersStillTalking,
    isTeam: outer.isTeamChat,
    disabled: isComposerDisabled,
    initialText: outer.prefillInputRef.current,
    onComposerCleared: () => {
      clearPrefillRef(outer.prefillInputRef);
    },
    availableModels: outer.availableModels,
    selectedModel: outer.selectedModel,
    onModelChange: outer.setSelectedModel,
    reasoningMode: outer.reasoningMode,
    reasoningEffort: outer.reasoningEffort,
    modelReasoning: outer.modelReasoning,
    onModelReasoningChange: outer.setModelReasoning,
    onReasoningChange: outer.handleReasoningChange,
    conversationMode: outer.conversationMode,
    onConversationModeChange: outer.handleConversationModeChange,
    sessionModes: outer.sessionModes,
    sessionMode: outer.sessionMode,
    onSessionModeChange: outer.handleSessionModeChange,
    hitlPolicy: outer.hitlPolicy,
    onHitlPolicyChange:
      outer.hitlEnabled || outer.isManagedChat
        ? outer.handleComposerHitlPolicyChange
        : undefined,
    lockThreadSettings: outer.composerSession?.owned === false,
    availableConnectors: outer.isTeamChat ? undefined : outer.chatConnectors,
    selectedConnectors: outer.isTeamChat ? [] : outer.selectedConnectors,
    onConnectorsChange: outer.isTeamChat
      ? undefined
      : outer.handleConnectorsChange,
    availableKnowledgeBases: outer.isTeamChat
      ? undefined
      : outer.chatKnowledgeBases,
    selectedKnowledgeBaseIds: outer.isTeamChat
      ? []
      : outer.selectedKnowledgeBaseIds,
    onKnowledgeBaseIdsChange: outer.isTeamChat
      ? undefined
      : outer.handleKnowledgeBaseIdsChange,
    availableSkills: outer.isTeamChat ? undefined : outer.chatSkills,
    availableAgents: outer.chatAgentOptions,
    availableExperts: outer.isTeamChat
      ? outer.teamExpertOptions
      : outer.chatAgentOptionsPickable,
    availableSubagents: outer.isTeamChat ? undefined : outer.chatSubagents,
    agentId: outer.resolvedAgentId,
    threadId: outer.activeThreadId,
    managed: outer.isManagedChat,
    sessionArtifacts: (outer.composerSession?.artifacts ?? []).map((item) => ({
      path: item.path,
      filename: item.path.split("/").pop(),
      agent_id: item.agent_id,
    })),
    isRemoteOffline: Boolean(
      outer.activeAgent?.bridge &&
      (outer.activeAgent.bridge_disconnected ||
        outer.activeAgent.state !== "running"),
    ),
    defaultModel: outer.activeAgent?.default_model ?? null,
    contextUsedTokens: outer.contextUsedTokens,
    contextMaxTokens: outer.contextMaxTokens,
    decisionSaved: outer.decisionSaved,
  };

  return {
    projectShell,
    showBridgeBar,
    showWorkspacePicker,
    activeWorkspace,
    isComposerDisabled,
    sharedComposerProps,
  };
}
