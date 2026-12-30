import { navAllowed } from "@/utils/permissions";
import { isDesktopShell } from "@/utils/desktopBridge";
import DevicePicker from "./components/DevicePicker";
import ChatInput from "./components/ChatInput";
import { ProjectChatComposer } from "./components/ProjectChatComposer";
import LocalExecutionBar from "./components/LocalExecutionBar";
import WorkspacePicker from "./components/WorkspacePicker";
import { ProjectComposerFooter } from "./components/ProjectComposerFooter";
import WorkspaceEditorDialog from "@/layouts/ProjectWorkspaceLayout/WorkspaceEditorDialog";
import { workspacesApi } from "@/api/modules/workspaces";
import { notifyWorkspacesChanged } from "@/layouts/ProjectWorkspaceLayout/projectStore";
import { useProjectShell } from "@/layouts/ProjectWorkspaceLayout/projectShellContext";
import type { ChatPageViewProps } from "./ChatPageView";

export function ChatPageComposer({ outer }: { outer: ChatPageViewProps }) {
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

  const sharedComposerProps = {
    ref: outer.chatInputRef,
    onSend: outer.wrappedHandleSend,
    onQueue: outer.enqueueUnlessSharedBusy,
    queuedItems: outer.displayQueuedItems,
    onRemoveQueued: outer.removeQueued,
    onReclaimQueued: outer.reclaimQueued,
    onSteerQueued: outer.handleSteerQueued,
    onCancel: outer.cancelStream,
    onNewChat: outer.handleNewChat,
    isStreaming: outer.isStreaming,
    holdSend: outer.membersStillTalking,
    isTeam: outer.isTeamChat,
    disabled: isComposerDisabled,
    initialText: outer.prefillInputRef.current,
    onComposerCleared: () => {
      outer.prefillInputRef.current = "";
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
    defaultModel: outer.activeAgent?.default_model ?? null,
    contextUsedTokens: outer.contextUsedTokens,
    contextMaxTokens: outer.contextMaxTokens,
    decisionSaved: outer.decisionSaved,
  };

  const attachedFooter = outer.isProjectLayout ? (
    <ProjectComposerFooter
      workspaces={outer.projectWorkspaces ?? []}
      selectedWorkspaceId={outer.effectiveWorkspaceId ?? null}
      activeWorkspace={activeWorkspace}
      activeAgent={outer.activeAgent ?? null}
      locked={Boolean(outer.activeThreadId)}
      onSelectWorkspace={outer.handleSelectWorkspace}
      onAddWorkspace={() => outer.setWorkspaceEditorOpen(true)}
      showWorkspacePicker={showWorkspacePicker}
      showBridgeBar={showBridgeBar}
      resolvedAgentId={outer.resolvedAgentId ?? null}
      activeThreadId={outer.activeThreadId ?? null}
      onOpenGit={projectShell?.onOpenWorkspaceGit}
      hasMessages={outer.messages.length > 0}
      managed={outer.isManagedChat}
      selectedConnectors={outer.isTeamChat ? [] : outer.selectedConnectors}
      isMobile={outer.isMobile}
      decisionSaved={outer.decisionSaved}
      onCompact={() => outer.wrappedHandleSend("/compact")}
      compactDisabled={outer.isStreaming || isComposerDisabled}
      contextUsedTokens={outer.contextUsedTokens}
      contextMaxTokens={outer.contextMaxTokens}
    />
  ) : null;

  const showDevicePicker = Boolean(
    !outer.isProjectLayout &&
    outer.resolvedAgentId &&
    !showBridgeBar &&
    !outer.isProjectRuntime &&
    !outer.effectiveWorkspaceId &&
    !outer.isTeamChat &&
    !isDesktopShell() &&
    navAllowed(outer.user, "bridge"),
  );
  const leading =
    !outer.isProjectLayout &&
    (showBridgeBar || showWorkspacePicker || showDevicePicker) ? (
      <div className="flex flex-wrap items-center gap-2">
        {showWorkspacePicker ? (
          <WorkspacePicker
            workspaces={outer.projectWorkspaces ?? []}
            selectedWorkspaceId={outer.effectiveWorkspaceId ?? null}
            activeAgent={outer.activeAgent ?? null}
            locked={Boolean(outer.activeThreadId)}
            onSelectWorkspace={outer.handleSelectWorkspace}
            onAddWorkspace={() => outer.setWorkspaceEditorOpen(true)}
          />
        ) : null}
        {showBridgeBar && outer.resolvedAgentId ? (
          <LocalExecutionBar
            agentId={outer.resolvedAgentId}
            threadId={outer.activeThreadId}
          />
        ) : showDevicePicker && outer.resolvedAgentId ? (
          <DevicePicker
            key={`${outer.resolvedAgentId}:${outer.activeThreadId ?? ""}`}
            agentId={outer.resolvedAgentId}
            threadId={outer.activeThreadId}
            disabled={outer.isStreaming || outer.membersStillTalking}
          />
        ) : null}
      </div>
    ) : null;

  return (
    <>
      {outer.isProjectLayout ? (
        <ProjectChatComposer
          {...sharedComposerProps}
          attachedFooter={attachedFooter}
          placeholder={outer.t(
            "project.composer.placeholder",
            "输入问题或指令…",
          )}
        />
      ) : (
        <ChatInput {...sharedComposerProps} leading={leading} />
      )}
      {showWorkspacePicker && outer.workspaceEditorOpen ? (
        <WorkspaceEditorDialog
          open={outer.workspaceEditorOpen}
          onOpenChange={outer.setWorkspaceEditorOpen}
          agents={outer.agents ?? []}
          onCreate={async (body) => {
            const res = await workspacesApi.create(body);
            notifyWorkspacesChanged();
            outer.handleSelectWorkspace(res.workspace.workspace_id);
            return res.workspace;
          }}
          onUpdate={async (workspaceId, body) => {
            const res = await workspacesApi.patch(workspaceId, body);
            notifyWorkspacesChanged();
            return res.workspace;
          }}
        />
      ) : null}
    </>
  );
}
