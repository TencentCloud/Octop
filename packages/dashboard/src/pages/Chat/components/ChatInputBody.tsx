import {
  Badge,
  cn,
  PromptInput,
  PromptInputBody,
  PromptInputTextarea,
} from "@octop/ui";
import SlashCommandMenu from "./SlashCommandMenu";
import MentionPickerMenu from "./MentionPickerMenu";
import ChatInputPreviewBar from "./ChatInputPreviewBar";
import ChatInputActionsRow from "./ChatInputActionsRow";
import ChatQueuedMessages from "./ChatQueuedMessages";
import { isSlashCommandText } from "../utils/slashText";
import type { ChatInputBodyProps } from "./chatInputTypes";

export function ChatInputBody(outer: ChatInputBodyProps) {
  return (
    <div
      ref={outer.shellRef}
      id="octop-chat-file-drop"
      data-file-drop-target=""
      data-octop-chat-drop="1"
      data-slot="ai-prompt-input"
      className={cn(
        "chat-input shrink-0 bg-background px-(--chat-column-pad-x,24px) pt-2 pb-3 max-md:px-3 max-md:pt-1.5 max-md:pb-[calc(0.75rem+max(env(safe-area-inset-bottom,0px),var(--keyboard-offset,0px)))] max-md:transition-[padding-bottom] max-md:duration-150 max-md:ease-[ease]",
        outer.showDrop && "group/drop-active",
      )}
      onDragEnter={outer.handleDragEnter}
      onDragLeave={outer.handleDragLeave}
      onDragOver={outer.handleDragOver}
      onDrop={outer.handleDrop}
    >
      {outer.leading ? (
        <div className="mx-auto mt-0 mb-2 max-w-(--chat-column-max,960px) min-w-70 pl-2">
          {outer.leading}
        </div>
      ) : null}
      {outer.taskDock ? (
        <div className="mx-auto mb-2 w-full max-w-(--chat-column-max,960px)">
          {outer.taskDock}
        </div>
      ) : null}
      <PromptInput
        className={cn(
          "chat-input-wrapper relative mx-auto my-0 min-h-0 w-full max-w-(--chat-column-max,960px) min-w-70 rounded-2xl border border-border bg-white px-3 pt-2 pb-2 shadow-(--shadow-surface) transition-[border-color,box-shadow,transform] duration-200 ease-(--octop-ease) hover:border-(--border-strong) focus-within:border-(--border-strong) focus-within:bg-white focus-within:ring-0 dark:bg-card dark:focus-within:bg-card max-md:min-h-0 max-md:px-3 max-md:py-2.5",
          outer.showDrop &&
            "scale-[1.005] border-(--focus-accent) bg-accent ring-[3px] ring-[color-mix(in_srgb,var(--focus-accent)_18%,transparent)]",
        )}
      >
        {outer.showDrop && (
          <div
            className="pointer-events-none absolute inset-0 z-5 flex items-center justify-center rounded-[inherit] border-[1.5px] border-dashed border-primary bg-background/90 p-3 text-center text-sm font-semibold text-primary select-none"
            data-testid="chat-drop-overlay"
          >
            {outer.t("upload.dropHint", "Drop files or a folder to upload")}
          </div>
        )}
        {outer.onRemoveQueued && outer.onReclaimQueued && (
          <div className="-mx-3.5 -mt-3 mb-2 overflow-hidden rounded-t-2xl max-md:-mx-3 max-md:-mt-2.5 max-md:mb-1.5">
            <ChatQueuedMessages
              items={outer.queuedItems}
              onRemove={outer.onRemoveQueued}
              onReclaim={outer.handleReclaimQueued}
              onSteer={outer.onSteerQueued}
            />
          </div>
        )}
        <ChatInputPreviewBar
          attachments={outer.attachments}
          uploading={outer.uploading}
          selectedConnectors={outer.selectedConnectors}
          selectedModel={outer.selectedModel}
          availableModels={outer.availableModels}
          availableConnectors={outer.availableConnectors}
          availableKnowledgeBases={outer.availableKnowledgeBases}
          onRemoveAttachment={outer.removeAttachment}
          onConnectorsChange={outer.onConnectorsChange}
          selectedKnowledgeBaseIds={outer.selectedKnowledgeBaseIds}
          onKnowledgeBaseIdsChange={outer.onKnowledgeBaseIdsChange}
          onModelChange={outer.onModelChange}
        />

        <PromptInputBody className="relative flex-row items-end gap-2">
          <PromptInputTextarea
            ref={outer.textareaRef}
            className="chat-user-text min-h-11 max-h-40 flex-1 px-0 py-1 text-base leading-relaxed text-foreground transition-[height] duration-150 placeholder:text-muted-foreground md:text-[15px] max-md:min-h-10"
            value={outer.text}
            onChange={(e) => {
              outer.userHasEditedRef.current = true;
              outer.handleTextChange(e.target.value);
            }}
            onKeyDown={outer.handleKeyDown}
            onPaste={outer.handlePaste}
            placeholder={
              outer.isStreaming || outer.holdSend
                ? outer.t(
                    "chat.steer.placeholder",
                    "Keep typing to queue a mid-turn steer…",
                  )
                : (outer.placeholder ??
                  outer.t("chatWelcome.inputPlaceholder", "Message Octop..."))
            }
            rows={1}
            disabled={Boolean(outer.disabled)}
            enterKeyHint={outer.isMobile ? "enter" : undefined}
          />
          {/*
            Slash badge (plan §14.5): octop's HarnessProcessor handles slash
            commands server-side. The composer doesn't intercept them — it
            just surfaces a small inline pill so the user sees they're
            issuing a command, not a regular message.
          */}
          {isSlashCommandText(outer.text) && (
            <Badge
              variant="secondary"
              data-testid="slash-badge"
              className="pointer-events-none absolute top-1.5 right-2 select-none"
            >
              /<span className="font-medium">slash</span>
            </Badge>
          )}
        </PromptInputBody>

        {outer.mentionMenuOpen && (
          <MentionPickerMenu
            items={outer.mentionItems}
            query={outer.mentionQuery}
            connectors={outer.availableConnectors}
            agents={outer.mentionAgents}
            subagents={outer.availableSubagents}
            filesLoading={outer.filesLoading}
            filesError={outer.filesError}
            filesTruncated={outer.filesTruncated}
            activeIndex={outer.mentionMenuIndex}
            onSelect={outer.handleMentionSelect}
            onHover={outer.setMentionMenuIndex}
          />
        )}

        {/* Slash command inline menu */}
        {outer.slashMenuOpen && outer.slashMenuFlat.length > 0 && (
          <div className="mx-0 mt-1.5 mb-1 max-h-[min(280px,38vh)] overflow-y-auto rounded-md border border-border bg-popover px-1.5 pt-1 pb-0.5 shadow-md animate-[chatShortcutFadeIn_0.12s_ease]">
            <SlashCommandMenu
              groups={outer.slashMenuGroups}
              flatItems={outer.slashMenuFlat}
              activeIndex={outer.slashMenuIndex}
              disabled={outer.isStreaming || outer.disabled}
              variant="inline"
              itemsGridClassName="grid grid-cols-2 gap-x-1.5 gap-y-1 px-0.5 pt-0 pb-1 min-[520px]:grid-cols-3"
              itemClassName="flex min-w-0 cursor-pointer flex-col items-start gap-0.5 rounded-sm border-0 bg-transparent px-2 py-1.5 text-left text-xs leading-tight text-foreground transition-[background,color] duration-150 disabled:cursor-not-allowed disabled:opacity-40"
              activeClassName="bg-accent text-accent-foreground"
              categoryClassName="col-span-full px-1 pt-1.5 pb-1 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase [&:not(:first-child)]:mt-0 [&:not(:first-child)]:border-t [&:not(:first-child)]:border-border [&:not(:first-child)]:pt-1.5"
              labelClassName="flex w-full min-w-0 items-center gap-1.5 text-xs font-medium [&>span:last-child]:min-w-0 [&>span:last-child]:flex-1 [&>span:last-child]:overflow-hidden [&>span:last-child]:text-ellipsis [&>span:last-child]:whitespace-nowrap"
              cmdClassName="max-w-full overflow-hidden rounded-xs bg-muted px-1.5 py-px font-mono text-[10px] text-ellipsis whitespace-nowrap text-muted-foreground max-md:text-xs"
              onSelect={outer.handleSlashSelect}
              onHover={outer.setSlashMenuIndex}
              footer={
                <div className="col-span-full mt-0.5 border-t border-border px-1 pt-1.5 pb-1 text-[10px] tracking-wide text-muted-foreground max-md:text-xs">
                  {outer.t(
                    "slash.menuHint",
                    "↑↓ navigate · Enter confirm · Esc close",
                  )}
                </div>
              }
            />
          </div>
        )}

        <ChatInputActionsRow
          isMobile={outer.isMobile}
          isStreaming={Boolean(outer.isStreaming || outer.holdSend)}
          isTeam={outer.isTeam}
          disabled={Boolean(outer.disabled)}
          canSend={outer.canSend}
          text={outer.text}
          polishing={outer.polishing}
          uploading={outer.uploading}
          recording={outer.recording}
          transcribing={outer.transcribing}
          voiceHoldToTalk={outer.realtimeVoice}
          onVoiceStart={() => void outer.startVoice()}
          onVoiceStop={() => void outer.stopVoice()}
          browserRecording={outer.browserRecording}
          browserReplayBusy={outer.browserReplayBusy}
          browserLastRecordingId={outer.browserLastRecordingId}
          onStartBrowserRecording={outer.onStartBrowserRecording}
          onStopBrowserRecording={outer.onStopBrowserRecording}
          onReplayBrowserRecording={outer.onReplayBrowserRecording}
          agentId={outer.agentId}
          threadId={outer.threadId}
          contextUsedTokens={outer.contextUsedTokens}
          contextMaxTokens={outer.contextMaxTokens}
          decisionSaved={outer.decisionSaved}
          onCompact={() => outer.onSend("/compact")}
          availableModels={outer.availableModels}
          selectedModel={outer.selectedModel}
          onModelChange={outer.onModelChange}
          reasoningMode={outer.reasoningMode}
          reasoningEffort={outer.reasoningEffort}
          modelReasoning={outer.modelReasoning}
          onModelReasoningChange={outer.onModelReasoningChange}
          onReasoningChange={outer.onReasoningChange}
          conversationMode={outer.conversationMode}
          onConversationModeChange={outer.onConversationModeChange}
          sessionModes={outer.sessionModes}
          sessionMode={outer.sessionMode}
          onSessionModeChange={outer.onSessionModeChange}
          hitlPolicy={outer.hitlPolicy}
          onHitlPolicyChange={outer.onHitlPolicyChange}
          lockThreadSettings={outer.lockThreadSettings}
          defaultModel={outer.defaultModel}
          availableConnectors={outer.availableConnectors}
          selectedConnectors={outer.selectedConnectors}
          onConnectorsChange={outer.onConnectorsChange}
          availableKnowledgeBases={outer.availableKnowledgeBases}
          selectedKnowledgeBaseIds={outer.selectedKnowledgeBaseIds}
          onKnowledgeBaseIdsChange={outer.onKnowledgeBaseIdsChange}
          availableSkills={outer.availableSkills}
          onInsertSkillCommand={outer.insertSkillCommand}
          availableExperts={outer.availableExperts.filter(
            (a: any) => a.agent_id !== outer.agentId,
          )}
          onInsertExpertMention={outer.insertExpertMention}
          availableSubagents={outer.availableSubagents}
          onInsertSubagentMention={outer.insertSubagentMention}
          slashPickerGroups={outer.slashPickerGroups}
          slashMenuItems={outer.slashMenuItems}
          onSlashShortcutSelect={outer.handleSlashSelect}
          managed={outer.managed}
          onFileSelect={outer.handleFileSelect}
          onFolderSelect={outer.handleFolderSelect}
          onNewChat={outer.onNewChat}
          onPolish={() => void outer.handlePolish()}
          onToggleVoice={() => outer.toggleVoice()}
          onCancel={outer.onCancel}
          onSubmit={outer.submitMessage}
        />

        {outer.attachedFooter ? (
          <div
            data-testid="chat-composer-attached-footer"
            className="-mx-3 -mb-2 mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-b-[15px] border-t border-border/60 bg-muted/35 px-3 py-1.5"
          >
            {outer.attachedFooter}
          </div>
        ) : null}

        <input
          ref={outer.fileInputRef}
          type="file"
          multiple
          style={{ display: "none" }}
          onChange={outer.handleFileChange}
        />
        <input
          ref={outer.folderInputRef}
          type="file"
          multiple
          style={{ display: "none" }}
          onChange={outer.handleFileChange}
        />
      </PromptInput>
      {!outer.isMobile && (
        <p className="mx-auto mt-2 mb-0 w-full max-w-(--chat-column-max,960px) p-0 text-center text-[11px] leading-snug text-muted-foreground select-none">
          {outer.t("chatWelcome.aiDisclaimer")}
        </p>
      )}
    </div>
  );
}
