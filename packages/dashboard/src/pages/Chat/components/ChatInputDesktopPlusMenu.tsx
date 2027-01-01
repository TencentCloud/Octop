import {
  BookOpen,
  Bot,
  CircleDot,
  Cpu,
  GraduationCap,
  Link2,
  Loader2,
  Paperclip,
  Play,
  Sparkles,
  Square,
  Wand2,
  Zap,
} from "lucide-react";
import {
  MenuItem,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  Tooltip,
} from "@octop/ui";
import { acpSessionModeText } from "@/api/modules/acp";
import type { CompactPickerKey } from "./chatInputActionsStyles";
import type { ChatInputActionsBarProps } from "./chatInputTypes";

export function ChatInputDesktopPlusMenu({
  outer,
}: {
  outer: ChatInputActionsBarProps;
}) {
  const renderSubContent = (key: CompactPickerKey) => (
    <MenuSubContent
      className="group/flyout chat-plus-flyout-panel flex h-fit max-h-[min(400px,var(--available-height,calc(100vh-16px)))] w-max min-w-0 max-w-[min(calc(100vw-48px),var(--available-width,calc(100vw-48px)))] flex-col overflow-hidden"
      data-testid="composer-plus-panel"
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden *:min-h-0 *:flex-1">
        {outer.renderPickerBody(key)}
      </div>
    </MenuSubContent>
  );

  return (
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
          {renderSubContent("mode")}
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
          {renderSubContent("model")}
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
          {renderSubContent("connector")}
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
          {renderSubContent("knowledge")}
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
          {renderSubContent("skill")}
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
          {renderSubContent("expert")}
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
          {renderSubContent("subagent")}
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
          {renderSubContent("shortcut")}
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
          {renderSubContent("upload")}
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
}
