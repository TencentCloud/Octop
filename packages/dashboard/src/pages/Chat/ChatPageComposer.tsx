import ChatInput from "./components/ChatInput";
import LocalExecutionBar from "./components/LocalExecutionBar";
import { TodoListView } from "../../components/TodoProgressPanel";

export function ChatPageComposer({ outer }: { outer: Record<string, any> }) {
  return (
    <ChatInput
      ref={outer.chatInputRef}
      leading={
        outer.activeAgent?.bridge && outer.resolvedAgentId ? (
          <LocalExecutionBar
            agentId={outer.resolvedAgentId}
            threadId={outer.activeThreadId}
          />
        ) : null
      }
      taskDock={
        outer.todoPlan ? (
          <TodoListView
            key={outer.activeThreadId ?? ""}
            items={outer.todoPlan.items}
            isStreaming={outer.todoPlanLive}
          />
        ) : null
      }
      onSend={outer.wrappedHandleSend}
      onQueue={outer.enqueueUnlessSharedBusy}
      queuedItems={outer.displayQueuedItems}
      onRemoveQueued={outer.removeQueued}
      onReclaimQueued={outer.reclaimQueued}
      onSteerQueued={outer.handleSteerQueued}
      onCancel={outer.cancelStream}
      onNewChat={outer.handleNewChat}
      isStreaming={outer.isStreaming}
      holdSend={outer.membersStillTalking}
      isTeam={outer.isTeamChat}
      disabled={
        !outer.agentChatReady ||
        outer.noAgents ||
        outer.memoryMaintBlocking ||
        outer.scheduledLocksInput ||
        (!outer.isManagedChat &&
          (!outer.modelsReady || outer.availableModels.length === 0))
      }
      initialText={outer.prefillInputRef.current}
      onComposerCleared={() => {
        outer.prefillInputRef.current = "";
      }}
      availableModels={outer.availableModels}
      selectedModel={outer.selectedModel}
      onModelChange={outer.setSelectedModel}
      reasoningMode={outer.reasoningMode}
      reasoningEffort={outer.reasoningEffort}
      onReasoningChange={outer.handleReasoningChange}
      conversationMode={outer.conversationMode}
      onConversationModeChange={outer.handleConversationModeChange}
      sessionModes={outer.sessionModes}
      sessionMode={outer.sessionMode}
      onSessionModeChange={outer.handleSessionModeChange}
      hitlPolicy={outer.hitlPolicy}
      onHitlPolicyChange={
        outer.hitlEnabled || outer.isManagedChat
          ? outer.handleComposerHitlPolicyChange
          : undefined
      }
      lockThreadSettings={outer.composerSession?.owned === false}
      availableConnectors={outer.isTeamChat ? undefined : outer.chatConnectors}
      selectedConnectors={outer.isTeamChat ? [] : outer.selectedConnectors}
      onConnectorsChange={
        outer.isTeamChat ? undefined : outer.handleConnectorsChange
      }
      availableKnowledgeBases={
        outer.isTeamChat ? undefined : outer.chatKnowledgeBases
      }
      selectedKnowledgeBaseIds={
        outer.isTeamChat ? [] : outer.selectedKnowledgeBaseIds
      }
      onKnowledgeBaseIdsChange={
        outer.isTeamChat ? undefined : outer.handleKnowledgeBaseIdsChange
      }
      availableSkills={outer.isTeamChat ? undefined : outer.chatSkills}
      availableAgents={outer.chatAgentOptions}
      availableExperts={
        outer.isTeamChat
          ? outer.teamExpertOptions
          : outer.chatAgentOptionsPickable
      }
      availableSubagents={outer.isTeamChat ? undefined : outer.chatSubagents}
      agentId={outer.resolvedAgentId}
      threadId={outer.activeThreadId}
      managed={outer.isManagedChat}
      defaultModel={outer.activeAgent?.default_model ?? null}
      contextUsedTokens={outer.contextUsedTokens}
      contextMaxTokens={outer.contextMaxTokens}
      decisionSaved={outer.decisionSaved}
    />
  );
}
