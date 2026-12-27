import {
  Send,
  Square,
  MessageSquarePlus,
  Paperclip,
  Zap,
  Link2,
  Sparkles,
  Wand2,
  Mic,
  CircleDot,
  Play,
  Loader2,
  Cpu,
  GraduationCap,
  BookOpen,
  Bot,
  Plus,
  ChevronLeft,
} from "lucide-react";
import {
  Tooltip,
  Popover,
  cn,
  Menu,
  MenuContent,
  MenuItem,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
  PromptInputButton,
  PromptInputFooter,
  PromptInputSubmit,
  PromptInputTools,
} from "@octop/ui";
import { catalogOffersUnattendedMode } from "@/api/modules/acp";
import { acpSessionModeText } from "@/api/modules/acp";
import LiveControlButton from "@/components/LiveControl/LiveControlButton";
import ContextWindowRing from "./ContextWindowRing";
import HitlPolicyPicker from "./HitlPolicyPicker";
import ManagedApprovalPicker from "./ManagedApprovalPicker";
import type { CompactPickerKey } from "./ChatInputActionsRow";
import type { ChatInputActionsBarProps } from "./chatInputTypes";

export function ChatInputActionsBar(outer: ChatInputActionsBarProps) {
  const renderDesktopSubContent = (key: CompactPickerKey) => (
    <MenuSubContent
      className="group/flyout chat-plus-flyout-panel flex h-fit max-h-[min(400px,calc(100vh-16px))] w-max min-w-0 max-w-[calc(100vw-48px)] flex-col overflow-hidden"
      data-testid="composer-plus-panel"
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden *:min-h-0 *:flex-1">
        {outer.renderPickerBody(key)}
      </div>
    </MenuSubContent>
  );

  const renderDesktopPlusMenuItems = () => (
    <>
      {outer.showModePicker && (
        <MenuSub>
          <MenuSubTrigger
            className={outer.PLUS_MENU_SUBTRIGGER_CLASS}
            disabled={outer.lockThreadSettings}
            title={outer.settingsLockedHint}
          >
            <span className={outer.PLUS_MENU_SUBTRIGGER_MAIN_CLASS}>
              <outer.ModeIcon size={16} />
              <span>{outer.t("chat.conversationMode.picker")}</span>
            </span>
            <span className="max-w-22 shrink-0 overflow-hidden text-ellipsis whitespace-nowrap text-right text-xs text-muted-foreground">
              {outer.showManagedModes
                ? outer.activeSessionMode
                  ? acpSessionModeText(
                      outer.activeSessionMode,
                      outer.i18n.language,
                      "name",
                    )
                  : outer.sessionMode
                : outer.t(`chat.conversationMode.${outer.conversationMode}`)}
            </span>
          </MenuSubTrigger>
          {renderDesktopSubContent("mode")}
        </MenuSub>
      )}
      {outer.showModelPicker && (
        <MenuSub>
          <MenuSubTrigger
            className={outer.PLUS_MENU_SUBTRIGGER_CLASS}
            disabled={outer.lockThreadSettings}
            title={outer.settingsLockedHint}
          >
            <span className={outer.PLUS_MENU_SUBTRIGGER_MAIN_CLASS}>
              <Cpu size={16} />
              <span>{outer.t("chat.selectModel", "Model")}</span>
            </span>
            <Tooltip
              title={outer.selectedModelTriggerLabel}
              mouseEnterDelay={0.4}
            >
              <span className="max-w-22 shrink-0 overflow-hidden text-ellipsis whitespace-nowrap text-right text-xs text-muted-foreground">
                {outer.selectedModelTriggerLabel}
              </span>
            </Tooltip>
          </MenuSubTrigger>
          {renderDesktopSubContent("model")}
        </MenuSub>
      )}
      {outer.showConnectorPicker && (
        <MenuSub>
          <MenuSubTrigger className={outer.PLUS_MENU_SUBTRIGGER_CLASS}>
            <span className={outer.PLUS_MENU_SUBTRIGGER_MAIN_CLASS}>
              <Link2 size={16} />
              <span>{outer.t("connectors.chatPicker")}</span>
              <outer.PlusMenuCount count={outer.selectedConnectors.length} />
            </span>
          </MenuSubTrigger>
          {renderDesktopSubContent("connector")}
        </MenuSub>
      )}
      {outer.showKnowledgePicker && (
        <MenuSub>
          <MenuSubTrigger className={outer.PLUS_MENU_SUBTRIGGER_CLASS}>
            <span className={outer.PLUS_MENU_SUBTRIGGER_MAIN_CLASS}>
              <BookOpen size={16} />
              <span>{outer.t("chat.knowledgePicker")}</span>
              <outer.PlusMenuCount
                count={outer.selectedKnowledgeBaseIds.length}
              />
            </span>
          </MenuSubTrigger>
          {renderDesktopSubContent("knowledge")}
        </MenuSub>
      )}
      {outer.showSkillPicker && (
        <MenuSub>
          <MenuSubTrigger className={outer.PLUS_MENU_SUBTRIGGER_CLASS}>
            <span className={outer.PLUS_MENU_SUBTRIGGER_MAIN_CLASS}>
              <Sparkles size={16} />
              <span>{outer.t("chat.skillPicker")}</span>
              <outer.PlusMenuCount count={outer.activeSkillSlugs.length} />
            </span>
          </MenuSubTrigger>
          {renderDesktopSubContent("skill")}
        </MenuSub>
      )}
      {outer.showExpertPicker && (
        <MenuSub>
          <MenuSubTrigger className={outer.PLUS_MENU_SUBTRIGGER_CLASS}>
            <span className={outer.PLUS_MENU_SUBTRIGGER_MAIN_CLASS}>
              <GraduationCap size={16} />
              <span>{outer.t("chat.expertPicker")}</span>
              <outer.PlusMenuCount
                count={outer.mentionedExperts.length}
                className="bg-[#d97706]"
              />
            </span>
          </MenuSubTrigger>
          {renderDesktopSubContent("expert")}
        </MenuSub>
      )}
      {outer.showSubagentPicker && (
        <MenuSub>
          <MenuSubTrigger className={outer.PLUS_MENU_SUBTRIGGER_CLASS}>
            <span className={outer.PLUS_MENU_SUBTRIGGER_MAIN_CLASS}>
              <Bot size={16} />
              <span>{outer.t("chat.subagentPicker")}</span>
              <outer.PlusMenuCount
                count={outer.mentionedSubagents.length}
                className="bg-[#0d9488]"
              />
            </span>
          </MenuSubTrigger>
          {renderDesktopSubContent("subagent")}
        </MenuSub>
      )}
      {outer.useCompactControls && !outer.managed && (
        <MenuSub>
          <MenuSubTrigger className={outer.PLUS_MENU_SUBTRIGGER_CLASS}>
            <span className={outer.PLUS_MENU_SUBTRIGGER_MAIN_CLASS}>
              <Zap size={16} />
              <span>{outer.t("shortcut.title", "快捷指令")}</span>
            </span>
          </MenuSubTrigger>
          {renderDesktopSubContent("shortcut")}
        </MenuSub>
      )}
      {outer.useCompactControls && (
        <MenuSub>
          <MenuSubTrigger className={outer.PLUS_MENU_SUBTRIGGER_CLASS}>
            <span className={outer.PLUS_MENU_SUBTRIGGER_MAIN_CLASS}>
              <Paperclip size={16} />
              <span>{outer.t("upload.action", "Upload")}</span>
            </span>
          </MenuSubTrigger>
          {renderDesktopSubContent("upload")}
        </MenuSub>
      )}
      {outer.useCompactControls && (
        <MenuItem
          className={outer.PLUS_MENU_ITEM_CLASS}
          disabled={outer.polishDisabled}
          onClick={() => {
            outer.onPolish();
            outer.closePlusMenu();
          }}
        >
          <Wand2
            size={16}
            className={outer.polishing ? outer.SPIN_ICON_CLASS : undefined}
          />
          <span>{outer.t("chat.polish.tooltip")}</span>
        </MenuItem>
      )}
      {outer.useCompactControls &&
        (outer.onStartBrowserRecording || outer.onStopBrowserRecording) && (
          <MenuItem
            className={outer.PLUS_MENU_ITEM_CLASS}
            disabled={outer.disabled || outer.browserReplayBusy}
            onClick={() => {
              if (outer.browserRecording) outer.onStopBrowserRecording?.();
              else outer.onStartBrowserRecording?.();
              outer.closePlusMenu();
            }}
          >
            {outer.browserRecording ? (
              <Square size={16} />
            ) : (
              <CircleDot size={16} />
            )}
            <span>
              {outer.browserRecording
                ? outer.t("browser.recordReplay.stop", "停止浏览器录制")
                : outer.t("browser.recordReplay.start", "开始浏览器录制")}
            </span>
          </MenuItem>
        )}
      {outer.useCompactControls && outer.onReplayBrowserRecording && (
        <MenuItem
          className={outer.PLUS_MENU_ITEM_CLASS}
          disabled={
            outer.disabled ||
            outer.browserRecording ||
            outer.browserReplayBusy ||
            !outer.browserLastRecordingId
          }
          onClick={() => {
            outer.onReplayBrowserRecording?.();
            outer.closePlusMenu();
          }}
        >
          {outer.browserReplayBusy ? (
            <Loader2 size={16} className={outer.SPIN_ICON_CLASS} />
          ) : (
            <Play size={16} />
          )}
          <span>
            {outer.browserLastRecordingId
              ? outer.t("browser.recordReplay.replay", "回放最近一次浏览器录制")
              : outer.t(
                  "browser.recordReplay.noRecording",
                  "请先完成一次浏览器录制",
                )}
          </span>
        </MenuItem>
      )}
    </>
  );

  const renderCompactPickerContent = () =>
    outer.compactPicker ? outer.renderPickerBody(outer.compactPicker) : null;

  const renderSecondaryActions = () => {
    const plusButton = (
      <button
        className={cn(
          outer.SECONDARY_BTN_CLASS,
          outer.overflowBadgeCount > 0 && outer.SECONDARY_BTN_ACTIVE_CLASS,
        )}
        type="button"
        aria-label={outer.t("chat.composerMore", "更多工具")}
        data-testid="composer-plus"
      >
        <Plus size={16} strokeWidth={1.7} />
        {outer.overflowBadgeCount > 0 && (
          <span className="pointer-events-none absolute -top-0.75 -right-0.75 h-3.75 min-w-3.75 rounded-full bg-[#2563eb] px-1 py-0 text-center text-[10px] leading-3.75 font-semibold text-white shadow-[0_0_0_1.5px_var(--popover)]">
            {outer.overflowBadgeCount}
          </span>
        )}
      </button>
    );

    const overflowIcon = (key: CompactPickerKey) => {
      switch (key) {
        case "mode":
          return <outer.ModeIcon size={16} strokeWidth={1.7} />;
        case "model":
          return <Cpu size={16} strokeWidth={1.7} />;
        case "connector":
          return <Link2 size={16} strokeWidth={1.7} />;
        case "knowledge":
          return <BookOpen size={16} strokeWidth={1.7} />;
        case "skill":
          return <Sparkles size={16} strokeWidth={1.7} />;
        case "expert":
          return <GraduationCap size={16} strokeWidth={1.7} />;
        case "subagent":
          return <Bot size={16} strokeWidth={1.7} />;
        case "shortcut":
          return <Zap size={16} strokeWidth={1.7} />;
        case "upload":
          return <Paperclip size={16} strokeWidth={1.7} />;
      }
    };

    return (
      <>
        {outer.flattenOverflow &&
          outer.overflowKeys.map((key: CompactPickerKey) => (
            <Popover
              key={key}
              trigger="click"
              placement="topLeft"
              arrow={false}
              open={outer.inlinePicker === key}
              onOpenChange={(open) => outer.setInlinePicker(open ? key : null)}
              content={outer.renderPickerBody(key)}
            >
              <Tooltip
                title={outer.compactPickerTitle[key]}
                mouseEnterDelay={0.4}
              >
                <button
                  className={outer.SECONDARY_BTN_CLASS}
                  type="button"
                  aria-label={outer.compactPickerTitle[key]}
                >
                  {overflowIcon(key)}
                </button>
              </Tooltip>
            </Popover>
          ))}
        {outer.showOverflowMenu && !outer.isMobile && (
          <Menu
            open={outer.overflowPopoverOpen}
            onOpenChange={(open) => {
              outer.setOverflowPopoverOpen(open);
              if (!open) outer.closeCompactPicker();
            }}
          >
            <Tooltip
              title={outer.t("chat.composerMore", "更多工具")}
              mouseEnterDelay={0.4}
            >
              <MenuTrigger render={plusButton} />
            </Tooltip>
            <MenuContent
              side="top"
              align="start"
              sideOffset={6}
              className="flex w-max min-w-65 max-w-[min(320px,calc(100vw-32px))] flex-col gap-0.5 p-1.5"
            >
              {renderDesktopPlusMenuItems()}
            </MenuContent>
          </Menu>
        )}
        {outer.showOverflowMenu && outer.isMobile && (
          <Popover
            trigger="click"
            placement="topLeft"
            arrow={false}
            open={outer.overflowPopoverOpen}
            overlayPadding="none"
            overlayClassName="overflow-hidden"
            content={
              <div className="relative w-max min-w-65 max-w-[min(440px,calc(100vw-32px))]">
                {!outer.compactPicker ? (
                  <div className="h-fit w-max min-w-65 max-w-[min(320px,calc(100vw-32px))] overflow-hidden rounded-[inherit]">
                    {outer.renderPlusMenu()}
                  </div>
                ) : (
                  <div
                    className="group/flyout chat-plus-flyout-panel flex h-fit max-h-[min(72vh,560px)] w-full min-w-0 max-w-[calc(100vw-32px)] flex-col overflow-hidden rounded-[inherit]"
                    data-testid="composer-plus-panel"
                  >
                    <button
                      type="button"
                      className="flex min-h-10 w-full cursor-pointer items-center gap-2 border-0 border-b border-border bg-transparent px-3 py-2 text-[13px] text-muted-foreground hover:bg-accent hover:text-foreground"
                      onClick={outer.closeCompactPicker}
                    >
                      <ChevronLeft size={16} />
                      <span>
                        {outer.compactPickerTitle[outer.compactPicker]}
                      </span>
                    </button>
                    <div className="flex min-h-0 flex-1 flex-col overflow-hidden *:min-h-0 *:flex-1">
                      {renderCompactPickerContent()}
                    </div>
                  </div>
                )}
              </div>
            }
            onOpenChange={(open) => {
              outer.setOverflowPopoverOpen(open);
              if (!open) outer.closeCompactPicker();
            }}
          >
            <Tooltip
              title={outer.t("chat.composerMore", "更多工具")}
              mouseEnterDelay={0.4}
            >
              {plusButton}
            </Tooltip>
          </Popover>
        )}
        {outer.onHitlPolicyChange &&
        outer.managed &&
        !catalogOffersUnattendedMode(outer.sessionModes ?? []) ? (
          <ManagedApprovalPicker
            policy={outer.hitlPolicy ?? { mode: "ask" }}
            onChange={outer.hitlChange ?? outer.onHitlPolicyChange}
            disabled={outer.lockThreadSettings}
            disabledHint={outer.settingsLockedHint}
          />
        ) : null}
        {outer.onHitlPolicyChange && !outer.managed ? (
          <HitlPolicyPicker
            policy={outer.hitlPolicy ?? { mode: "ask" }}
            onChange={outer.hitlChange ?? outer.onHitlPolicyChange}
            disabled={outer.lockThreadSettings}
            disabledHint={outer.settingsLockedHint}
          />
        ) : null}
        {!outer.useCompactControls && !outer.managed && (
          <Popover
            trigger="click"
            placement="topLeft"
            open={outer.shortcutOpen}
            onOpenChange={outer.setShortcutOpen}
            overlayPadding="none"
            content={outer.shortcutMenu}
          >
            <Tooltip
              title={outer.t("shortcut.title", "快捷指令")}
              mouseEnterDelay={0.4}
            >
              <button
                className={outer.SECONDARY_BTN_CLASS}
                type="button"
                aria-label={outer.t("shortcut.title", "快捷指令")}
              >
                <Zap size={16} strokeWidth={1.7} />
              </button>
            </Tooltip>
          </Popover>
        )}
        {!outer.useCompactControls && (
          <Popover
            trigger="click"
            placement="topLeft"
            open={outer.uploadOpen}
            onOpenChange={outer.setUploadOpen}
            overlayPadding="none"
            content={outer.renderUploadMenu(() => outer.setUploadOpen(false))}
          >
            <Tooltip
              title={outer.t("upload.tooltip", "Upload")}
              mouseEnterDelay={0.4}
            >
              <button
                className={outer.SECONDARY_BTN_CLASS}
                type="button"
                disabled={outer.uploading}
                aria-label={outer.t("upload.tooltip", "Upload")}
                aria-haspopup="menu"
              >
                <Paperclip size={16} strokeWidth={1.7} />
              </button>
            </Tooltip>
          </Popover>
        )}
      </>
    );
  };

  return (
    <PromptInputFooter
      ref={outer.actionsRowRef}
      data-compact={outer.useCompactControls ? "true" : undefined}
      className={cn(
        "chat-actions-row group/actions-row mt-1.5 items-center justify-start overflow-visible border-t-0 px-0 pt-1 pb-0 max-md:mt-1 max-md:flex-wrap max-md:gap-1 max-md:pt-1",
        outer.useCompactControls && "flex-wrap gap-1",
      )}
    >
      <PromptInputTools className="chat-secondary-actions order-1 flex-none items-center gap-2 pr-0.5 max-md:flex-auto max-md:gap-1 max-md:overflow-x-auto max-md:overflow-y-visible max-md:scrollbar-none max-md:[&::-webkit-scrollbar]:hidden">
        {renderSecondaryActions()}
      </PromptInputTools>
      {outer.conversationMode !== "craft" && !outer.isCompact ? (
        <p
          className="chat-mode-hint pointer-events-none order-2 m-0 ml-4 inline-flex min-w-0 flex-[0_1_auto] items-center gap-1.5 overflow-hidden text-ellipsis whitespace-nowrap text-xs leading-tight text-muted-foreground select-none group-data-[compact=true]/actions-row:order-0 group-data-[compact=true]/actions-row:ml-0 group-data-[compact=true]/actions-row:flex-[1_0_100%] group-data-[compact=true]/actions-row:pt-0 group-data-[compact=true]/actions-row:pb-0.5 max-md:order-0 max-md:ml-0 max-md:flex-[1_0_100%] max-md:pt-0 max-md:pb-0.5 [&_span]:overflow-hidden [&_span]:text-ellipsis [&_svg]:shrink-0"
          data-testid="conversation-mode-hint"
        >
          <outer.ModeIcon size={14} aria-hidden />
          <span>
            {outer.t(`chat.conversationMode.${outer.conversationMode}Reminder`)}
          </span>
        </p>
      ) : null}
      <div className="chat-input-actions order-3 ml-auto flex shrink-0 items-center gap-1.5 max-md:gap-1">
        {!outer.managed && (
          <ContextWindowRing
            usedTokens={outer.contextUsedTokens}
            usageEstimated={outer.contextUsedTokens == null}
            maxTokens={outer.contextMaxTokens}
            agentId={outer.agentId}
            threadId={outer.threadId}
            selectedConnectors={outer.selectedConnectors}
            isMobile={outer.isMobile}
            decisionSaved={outer.decisionSaved}
            onCompact={outer.onCompact}
            compactDisabled={outer.isStreaming || outer.disabled}
          />
        )}
        {/* Desktop: dedicated newChatBtn; mobile: replace polish with new-chat */}
        {outer.useCompactControls ? (
          <Tooltip title={outer.t("chatWelcome.newChat")} mouseEnterDelay={0.4}>
            <PromptInputButton
              className={outer.NEW_CHAT_BTN_CLASS}
              onClick={outer.onNewChat}
              size="icon"
            >
              <MessageSquarePlus size={16} strokeWidth={1.7} />
            </PromptInputButton>
          </Tooltip>
        ) : (
          <>
            <Tooltip
              title={outer.t("chatWelcome.newChat")}
              mouseEnterDelay={0.4}
            >
              <PromptInputButton
                className={outer.NEW_CHAT_BTN_CLASS}
                onClick={outer.onNewChat}
                size="icon"
              >
                <MessageSquarePlus size={16} strokeWidth={1.7} />
              </PromptInputButton>
            </Tooltip>
            <Tooltip
              title={outer.t("chat.polish.tooltip")}
              mouseEnterDelay={0.4}
            >
              <PromptInputButton
                className={outer.SECONDARY_BTN_CLASS}
                onClick={outer.onPolish}
                size="icon"
                disabled={outer.polishDisabled}
              >
                <Wand2
                  size={16}
                  strokeWidth={1.7}
                  className={
                    outer.polishing ? outer.SPIN_ICON_CLASS : undefined
                  }
                />
              </PromptInputButton>
            </Tooltip>
          </>
        )}
        <Tooltip
          title={
            !outer._sttAvailable
              ? outer.t(
                  "voice.sttNotAvailable",
                  "此设备不支持语音输入（需要 HTTPS）",
                )
              : outer.voiceHoldToTalk
                ? outer.recording
                  ? outer.t("voice.releaseToStop", "松开结束")
                  : outer.t("voice.holdToTalk", "按住说话")
                : outer.recording
                  ? outer.t("voice.stopRecording", "停止录音")
                  : outer.transcribing
                    ? outer.t("voice.transcribing", "识别中…")
                    : outer.t("voice.startRecording", "语音输入")
          }
          mouseEnterDelay={0.4}
        >
          <button
            className={cn(
              outer.SECONDARY_BTN_CLASS,
              (outer.recording || outer.transcribing) &&
                outer.SECONDARY_BTN_ACTIVE_CLASS,
            )}
            type="button"
            // Dictation only fills the composer, so it stays available while a
            // reply is still streaming.
            disabled={
              outer.disabled || outer.transcribing || !outer._sttAvailable
            }
            onClick={outer.voiceHoldToTalk ? undefined : outer.onToggleVoice}
            onPointerDown={
              outer.voiceHoldToTalk
                ? (event) => {
                    event.preventDefault();
                    outer.handleVoicePressStart();
                  }
                : undefined
            }
            onPointerUp={
              outer.voiceHoldToTalk ? outer.handleVoicePressEnd : undefined
            }
            onPointerLeave={
              outer.voiceHoldToTalk ? outer.handleVoicePressEnd : undefined
            }
            onPointerCancel={
              outer.voiceHoldToTalk ? outer.handleVoicePressEnd : undefined
            }
            onContextMenu={
              outer.voiceHoldToTalk
                ? (event) => event.preventDefault()
                : undefined
            }
            style={
              outer.voiceHoldToTalk
                ? { touchAction: "none", userSelect: "none" }
                : undefined
            }
          >
            <Mic size={16} strokeWidth={1.7} />
          </button>
        </Tooltip>
        {(outer.onStartBrowserRecording || outer.onStopBrowserRecording) &&
          (!outer.useCompactControls || outer.browserRecording) && (
            <Tooltip
              title={
                outer.browserRecording
                  ? outer.t("browser.recordReplay.stop", "停止浏览器录制")
                  : outer.t("browser.recordReplay.start", "开始浏览器录制")
              }
              mouseEnterDelay={0.4}
            >
              <button
                className={cn(
                  outer.SECONDARY_BTN_CLASS,
                  outer.browserRecording && outer.SECONDARY_BTN_RECORDING_CLASS,
                )}
                type="button"
                disabled={outer.disabled || outer.browserReplayBusy}
                onClick={
                  outer.browserRecording
                    ? outer.onStopBrowserRecording
                    : outer.onStartBrowserRecording
                }
              >
                {outer.browserRecording ? (
                  <Square size={14} strokeWidth={1.7} />
                ) : (
                  <CircleDot size={16} strokeWidth={1.7} />
                )}
              </button>
            </Tooltip>
          )}
        {outer.onReplayBrowserRecording &&
          (!outer.useCompactControls || outer.browserReplayBusy) && (
            <Tooltip
              title={
                outer.browserLastRecordingId
                  ? outer.t(
                      "browser.recordReplay.replay",
                      "回放最近一次浏览器录制",
                    )
                  : outer.t(
                      "browser.recordReplay.noRecording",
                      "请先完成一次浏览器录制",
                    )
              }
              mouseEnterDelay={0.4}
            >
              <button
                className={cn(
                  outer.SECONDARY_BTN_CLASS,
                  outer.browserReplayBusy && outer.SECONDARY_BTN_ACTIVE_CLASS,
                )}
                type="button"
                disabled={
                  outer.disabled ||
                  outer.browserRecording ||
                  outer.browserReplayBusy ||
                  !outer.browserLastRecordingId
                }
                onClick={outer.onReplayBrowserRecording}
              >
                {outer.browserReplayBusy ? (
                  <Loader2
                    size={16}
                    strokeWidth={1.7}
                    className={outer.SPIN_ICON_CLASS}
                  />
                ) : (
                  <Play size={16} strokeWidth={1.7} />
                )}
              </button>
            </Tooltip>
          )}
        <LiveControlButton
          agentId={!outer.isTeam && !outer.managed ? outer.agentId : null}
          className={outer.SECONDARY_BTN_CLASS}
          disabled={outer.disabled}
        />
        {outer.isStreaming ? (
          outer.canSend ? (
            // Queue into the chip bar; ↵ Steer lives on the chip row.
            <Tooltip title={outer.t("chat.queue.action")} mouseEnterDelay={0.4}>
              <PromptInputSubmit
                status="ready"
                className={outer.SEND_BTN_CLASS}
                onClick={outer.onSubmit}
                title={outer.t("chat.queue.action")}
                aria-label={outer.t("chat.queue.action")}
              >
                <Send
                  size={15}
                  strokeWidth={1.8}
                  style={{ transform: "translate(-0.5px, 0.5px)" }}
                />
              </PromptInputSubmit>
            </Tooltip>
          ) : (
            <Tooltip
              title={
                outer.isTeam
                  ? outer.t("chat.stopTeamHint", {
                      defaultValue:
                        "停止本轮生成；已开始的成员回复可能仍会继续推送",
                    })
                  : outer.t("chat.stop", "Stop")
              }
              mouseEnterDelay={0.4}
            >
              <PromptInputSubmit
                status="streaming"
                className={outer.SEND_BTN_CLASS}
                onClick={outer.onCancel}
                title={
                  outer.isTeam
                    ? outer.t("chat.stopTeamHint", {
                        defaultValue:
                          "停止本轮生成；已开始的成员回复可能仍会继续推送",
                      })
                    : outer.t("chat.stop", "Stop")
                }
                aria-label={outer.t("chat.stop", "Stop")}
              >
                <Square size={13} strokeWidth={2} className="!size-[13px]" />
              </PromptInputSubmit>
            </Tooltip>
          )
        ) : (
          <PromptInputSubmit
            status="ready"
            className={outer.SEND_BTN_CLASS}
            onClick={outer.onSubmit}
            disabled={!outer.canSend}
            title={outer.t("chat.send", "Send")}
            aria-label={outer.t("chat.send", "Send")}
          >
            <Send
              size={15}
              strokeWidth={1.8}
              style={{ transform: "translate(-0.5px, 0.5px)" }}
            />
          </PromptInputSubmit>
        )}
      </div>
    </PromptInputFooter>
  );
}
